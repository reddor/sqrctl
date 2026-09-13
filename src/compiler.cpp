#include "sqrctl/engine.hpp"
#include <algorithm>
#include <cmath>
#include <functional>
#include <numeric>

namespace sqrctl {
namespace {
using Signal = std::vector<uint32_t>;
class Builder {
    const Document& d;
    PlanSpec& plan;
    const Assets& assets;
    bool optimize, inside_instrument;
    std::string scope;
    std::map<std::string, Signal> cache;
    std::set<std::string> visiting;
    std::map<std::string, std::pair<uint32_t, uint32_t>> external;
    std::vector<std::pair<std::string, Signal>> feedbacks;
    std::map<std::string, uint32_t>& instrument_ids;

  public:
    Program program;
    Builder(const Document& doc, PlanSpec& p, const Assets& a, bool opt, std::map<std::string, uint32_t>& ids,
            std::string group = "root", std::map<std::string, std::pair<uint32_t, uint32_t>> ex = {})
        : d(doc), plan(p), assets(a), optimize(opt), inside_instrument(group != "root"),
          scope(std::move(group)), external(std::move(ex)), instrument_ids(ids) {}
    uint32_t emit(Op op) {
        if (program.ops.size() >= max_operations)
            throw Error("capacity", "Operator capacity exceeded");
        if (optimize && (op.kernel == Kernel::add || op.kernel == Kernel::multiply)) {
            const auto& a = program.ops.at(op.in[0]);
            const auto& b = program.ops.at(op.in[1]);
            if (a.kernel == Kernel::constant && b.kernel == Kernel::constant) {
                op.value = op.kernel == Kernel::add ? a.value + b.value : a.value * b.value;
                op.kernel = Kernel::constant;
            }
        }
        program.ops.push_back(op);
        return uint32_t(program.ops.size() - 1);
    }
    uint32_t add(uint32_t a, uint32_t b, bool implicit = false) {
        Op op;
        op.kernel = Kernel::add;
        op.in[0] = a;
        op.in[1] = b;
        if (optimize && program.ops[a].kernel == Kernel::constant &&
            program.ops[b].kernel == Kernel::constant) {
            op.kernel = Kernel::constant;
            op.value = program.ops[a].value + program.ops[b].value;
        }
        if (implicit)
            ++plan.implicit_adds;
        return emit(op);
    }
    Signal input(const Node& n, const std::string& port) {
        const auto token = n.id + "/input/" + port;
        if (cache.contains(token))
            return cache.at(token);
        std::vector<Signal> sources;
        for (const auto& [id, e] : d.edges)
            if (e.to == n.id && e.input == port)
                sources.push_back(output(e.from, e.output));
        Signal result;
        if (sources.empty()) {
            auto ports = d.inputs(n);
            auto it = std::find_if(ports.begin(), ports.end(), [&](const Port& p) { return p.id == port; });
            if (it == ports.end() || it->kind != "signal")
                throw Error("invalid_port", "Unknown signal input: " + n.id + "/" + port);
            auto values = d.values(n, *it);
            for (uint32_t c = 0; c < values.size(); ++c) {
                Op op;
                op.kernel = n.data.value("immutable", false) ? Kernel::constant : Kernel::parameter;
                op.value = values[c];
                op.key = parameter_key(n, port, c);
                result.push_back(emit(op));
            }
        } else {
            size_t width = 1;
            for (const auto& s : sources)
                width = std::max(width, s.size());
            for (size_t c = 0; c < width; ++c) {
                auto value = sources[0][c % sources[0].size()];
                for (size_t i = 1; i < sources.size(); ++i)
                    value = add(value, sources[i][c % sources[i].size()], true);
                result.push_back(value);
            }
        }
        cache[token] = result;
        return result;
    }
    Signal output(const std::string& id, const std::string& port) {
        const auto token = id + "/output/" + port;
        if (cache.contains(token))
            return cache.at(token);
        if (!visiting.insert(token).second)
            throw Error("cycle", "Zero-delay signal cycle at " + token);
        const auto& n = d.nodes.at(id);
        Signal result;
        if (n.type == "group") {
            for (const auto& [cid, c] : d.nodes)
                if (c.parent == id && c.type == "group.output" && c.data.at("port") == port)
                    result = input(c, "in");
        } else if (n.type == "group.input") {
            const std::string p = n.data.at("port");
            if (n.parent == scope && inside_instrument) {
                auto [base, count] = external.at(p);
                for (uint32_t c = 0; c < count; ++c) {
                    Op op;
                    op.kernel = Kernel::external;
                    op.arg = base + c;
                    result.push_back(emit(op));
                }
            } else
                result = input(d.nodes.at(n.parent), p);
        } else if (n.type == "instrument") {
            if (!instrument_ids.contains(id)) {
                std::map<std::string, std::pair<uint32_t, uint32_t>> ext;
                InstrumentSpec inst;
                inst.key = stable_key(id + ":" + std::to_string(n.incarnation));
                inst.voices = n.data.value("voices", 16);
                for (const auto& p : d.inputs(n))
                    if (p.kind == "signal") {
                        auto s = input(n, p.id);
                        ext[p.id] = {uint32_t(inst.inputs.size()), uint32_t(s.size())};
                        inst.inputs.insert(inst.inputs.end(), s.begin(), s.end());
                    }
                if (inst.inputs.size() > max_channels)
                    throw Error("capacity", "Instrument external signals exceed 32 channels");
                Builder child(d, plan, assets, optimize, instrument_ids, id, ext);
                std::map<std::string, Signal> ports;
                for (const auto& [cid, c] : d.nodes)
                    if (c.parent == id && c.type == "group.output" &&
                        c.data.value("kind", std::string("signal")) == "signal") {
                        auto s = child.input(c, "in");
                        Signal indices;
                        for (auto value : s) {
                            indices.push_back(uint32_t(child.program.outputs.size()));
                            child.program.outputs.push_back(value);
                        }
                        ports[c.data.at("port")] = indices;
                    }
                child.finish_feedback();
                inst.program = std::move(child.program);
                if (inst.program.outputs.empty() || inst.program.outputs.size() > max_channels)
                    throw Error("invalid_instrument", "Instrument needs 1..32 signal output channels");
                uint32_t index = uint32_t(plan.instruments.size());
                instrument_ids[id] = index;
                plan.instruments.push_back(std::move(inst));
                for (const auto& [name, channels] : ports) {
                    Signal out;
                    for (auto c : channels) {
                        Op op;
                        op.kernel = Kernel::instrument;
                        op.arg = index;
                        op.value = float(c);
                        op.key = parameter_key(n, "output/" + name, c);
                        out.push_back(emit(op));
                    }
                    cache[id + "/output/" + name] = out;
                }
            }
            result = cache.at(token);
        } else if (n.type == "automation") {
            const auto lane = compile_automation(d, n);
            for (uint32_t c = 0; c < lane.targets.size(); ++c) {
                Op op;
                op.kernel = Kernel::parameter;
                op.key = lane.targets[c];
                op.value = lane.points.front().values[c];
                result.push_back(emit(op));
            }
        } else if (n.type == "constant")
            result = input(n, "value");
        else if (n.type == "channel.map") {
            auto s = input(n, "in");
            for (int c : n.data.at("channels")) {
                if (size_t(c) >= s.size())
                    throw Error("invalid_channel", "Channel map outside input width");
                result.push_back(s[c]);
            }
        } else if (n.type == "channel.merge") {
            result = input(n, "a");
            auto b = input(n, "b");
            result.insert(result.end(), b.begin(), b.end());
        } else if (n.type == "channel.sum") {
            auto s = input(n, "in");
            auto v = s.front();
            for (size_t i = 1; i < s.size(); ++i)
                v = add(v, s[i]);
            result = {v};
        } else if (n.type == "feedback") {
            const uint32_t width = n.data.value("channels", 1u);
            if (!width || width > max_channels)
                throw Error("capacity", "Invalid feedback width");
            for (uint32_t c = 0; c < width; ++c) {
                Op op;
                op.kernel = Kernel::feedback_read;
                op.key = parameter_key(n, "feedback", c);
                result.push_back(emit(op));
            }
            feedbacks.emplace_back(id, result);
        } else {
            std::vector<Signal> inputs;
            size_t width = 1;
            for (const auto& p : d.inputs(n))
                if (p.kind == "signal") {
                    inputs.push_back(input(n, p.id));
                    width = std::max(width, inputs.back().size());
                }
            if (n.type == "audio.input")
                width = n.data.value("channels", 2u);
            for (uint32_t c = 0; c < width; ++c) {
                Op op;
                op.key = parameter_key(n, "output/" + port, c);
                for (size_t i = 0; i < inputs.size() && i < op.in.size(); ++i)
                    op.in[i] = inputs[i][c % inputs[i].size()];
                if (n.type == "add")
                    op.kernel = Kernel::add;
                else if (n.type == "multiply" || n.type == "gain")
                    op.kernel = Kernel::multiply;
                else if (n.type == "oscillator")
                    op.kernel =
                        n.data.value("wave", std::string("sine")) == "saw" ? Kernel::saw : Kernel::sine;
                else if (n.type == "noise")
                    op.kernel = Kernel::noise;
                else if (n.type == "pulse")
                    op.kernel = Kernel::pulse;
                else if (n.type == "adsr")
                    op.kernel = Kernel::adsr;
                else if (n.type == "filter.svf") {
                    op.kernel = Kernel::svf;
                    auto mode = n.data.value("mode", std::string("lowpass"));
                    op.arg = mode == "highpass" ? 1 : mode == "bandpass" ? 2 : mode == "notch" ? 3 : 0;
                } else if (n.type == "filter")
                    op.kernel = Kernel::filter;
                else if (n.type == "clip")
                    op.kernel = Kernel::clip;
                else if (n.type == "delay") {
                    op.kernel = Kernel::delay;
                    op.arg = uint32_t(plan.sample_rate * 2) + 1;
                } else if (n.type == "envelope")
                    op.kernel = Kernel::envelope;
                else if (n.type == "audio.input") {
                    op.kernel = Kernel::audio_input;
                    op.arg = c;
                } else if (n.type == "note") {
                    if (!inside_instrument)
                        throw Error("invalid_note", "Note signals require an instrument group");
                    op.kernel = port == "pitch"  ? Kernel::note_pitch
                                : port == "gate" ? Kernel::note_gate
                                                 : Kernel::note_velocity;
                } else if (n.type == "sample") {
                    const std::string asset = n.data.at("asset");
                    auto it = assets.find(asset);
                    if (it == assets.end())
                        throw Error("missing_asset", "Missing sample asset: " + asset);
                    op.kernel = Kernel::sample;
                    op.arg = uint32_t(plan.samples.size());
                    plan.samples.push_back(it->second);
                } else
                    throw Error("unsupported_node", "Cannot render node " + n.id + " of type " + n.type);
                result.push_back(emit(op));
            }
        }
        if (result.empty() || result.size() > max_channels)
            throw Error("invalid_signal", "Invalid output width: " + token);
        visiting.erase(token);
        cache[token] = result;
        return result;
    }
    void finish_feedback() {
        for (size_t i = 0; i < feedbacks.size(); ++i) {
            auto [id, reads] = feedbacks[i];
            auto s = input(d.nodes.at(id), "in");
            for (size_t c = 0; c < reads.size(); ++c) {
                Op op;
                op.kernel = Kernel::feedback_write;
                op.arg = reads[c];
                op.in[0] = s[c % s.size()];
                emit(op);
            }
        }
    }
};
void trace_midi(const Document& d, const std::string& id, const std::string& port, Route route,
                std::set<std::string> path, std::vector<Route>& out) {
    const auto token = id + "/" + port;
    if (!path.insert(token).second)
        throw Error("cycle", "MIDI cycle at " + token);
    const auto& n = d.nodes.at(id);
    if (n.type == "midi.input" || n.type == "sequencer") {
        route.source = stable_key(id + ":" + std::to_string(n.incarnation));
        std::reverse(route.steps.begin(), route.steps.end());
        out.push_back(std::move(route));
        if (out.size() > 512)
            throw Error("capacity", "Too many MIDI routes");
        return;
    }
    std::string target = id, input = "in";
    if (n.type == "group.input") {
        target = n.parent;
        input = n.data.at("port");
    } else if (n.type == "group") {
        for (const auto& [cid, c] : d.nodes)
            if (c.parent == id && c.type == "group.output" && c.data.at("port") == port) {
                target = cid;
                break;
            }
    } else if (n.type == "midi.transpose")
        route.steps.push_back({n.data.value("semitones", 0), -1, 0, 127});
    else if (n.type == "midi.filter")
        route.steps.push_back(
            {0, n.data.value("channel", -1), n.data.value("low", 0), n.data.value("high", 127)});
    else if (n.type != "midi.merge")
        throw Error("invalid_midi", "Unsupported MIDI route node: " + id);
    if (route.steps.size() > 32)
        throw Error("capacity", "MIDI route depth exceeds 32");
    for (const auto& [eid, e] : d.edges)
        if (e.to == target && e.input == input)
            trace_midi(d, e.from, e.output, route, path, out);
}
} // namespace
PlanSpec compile(const Document& d, float sr, bool optimize, const Assets& assets) {
    d.validate();
    if (!std::isfinite(sr) || sr < 8000 || sr > 192000)
        throw Error("invalid_rate", "Sample rate must be 8000..192000");
    // Reject cycles even in currently inaudible portions of the document.
    std::set<std::string> visiting, done;
    std::function<void(const std::string&)> visit = [&](const std::string& id) {
        if (done.contains(id))
            return;
        if (!visiting.insert(id).second)
            throw Error("cycle", "Cycle at node " + id);
        if (d.nodes.at(id).type != "feedback")
            for (const auto& [eid, e] : d.edges)
                if (e.to == id)
                    visit(e.from);
        visiting.erase(id);
        done.insert(id);
    };
    for (const auto& [id, n] : d.nodes)
        visit(id);
    PlanSpec p;
    p.sample_rate = sr;
    p.tempo = d.transport.value("tempo", 120.0f);
    p.revision = d.revision;
    std::map<std::string, uint32_t> instruments;
    Builder b(d, p, assets, optimize, instruments);
    std::vector<Signal> sinks;
    for (const auto& [id, n] : d.nodes)
        if (n.type == "audio.output") {
            if (n.parent != "root")
                throw Error("invalid_output", "Audio output must be in root; use group.output inside groups");
            sinks.push_back(b.input(n, "in"));
        }
    size_t width = 0;
    for (const auto& s : sinks)
        width = std::max(width, s.size());
    for (size_t c = 0; c < width; ++c) {
        auto v = sinks[0][c % sinks[0].size()];
        for (size_t i = 1; i < sinks.size(); ++i)
            v = b.add(v, sinks[i][c % sinks[i].size()], true);
        b.program.outputs.push_back(v);
    }
    b.finish_feedback();
    p.root = std::move(b.program);
    for (const auto& [id, n] : d.nodes) {
        int32_t instrument = -1;
        uint64_t endpoint = 0;
        if (n.type == "instrument" && instruments.contains(id))
            instrument = instruments.at(id);
        else if (n.type == "midi.output")
            endpoint = stable_key(id + ":" + std::to_string(n.incarnation));
        else if (n.type == "sequencer") {
            p.sequences.push_back(compile_sequence(n));
            continue;
        } else if (n.type == "automation") {
            if (n.data.value("enabled", true))
                p.automation.push_back(compile_automation(d, n));
            continue;
        } else
            continue;
        for (const auto& [eid, e] : d.edges)
            if (e.to == id && e.input == (instrument >= 0 ? "midi" : "in"))
                trace_midi(d, e.from, e.output, Route{0, instrument, endpoint, {}}, {}, p.routes);
    }
    return p;
}
Json describe_plan(const PlanSpec& p, bool share_work) {
    size_t shared = 0, expanded = 0, calls = 0, shared_calls = 0, coefficients = 0;
    auto count = [&](const Program& program, uint32_t voices, bool instrument) {
        const auto analysis = analyze_program(program, instrument, voices, share_work);
        calls += analysis.calls.size() * voices + analysis.shared_calls.size();
        shared_calls += analysis.shared_calls.size();
        coefficients += analysis.coefficients.size();
        for (const auto& op : program.ops) {
            expanded += voices;
            if (op.kernel == Kernel::parameter)
                ++shared;
        }
    };
    count(p.root, 1, false);
    for (const auto& instrument : p.instruments)
        count(instrument.program, instrument.voices, true);
    return {{"revision", std::to_string(p.revision)},
            {"operators", p.root.ops.size()},
            {"channels", p.root.outputs.size()},
            {"implicitAdds", p.implicit_adds},
            {"instruments", p.instruments.size()},
            {"midiRoutes", p.routes.size()},
            {"automationLanes", p.automation.size()},
            {"sharedParameters", shared},
            {"sharedVoiceOperators", shared_calls},
            {"sharedCoefficientSets", coefficients},
            {"expandedOperators", expanded},
            {"renderCalls", calls},
            {"sampleRate", p.sample_rate}};
}
} // namespace sqrctl
