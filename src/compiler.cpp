#include "sqrctl/engine.hpp"
#include <algorithm>
#include <cmath>
#include <numeric>

namespace sqrctl {
namespace {
using Signal = std::vector<uint32_t>;
uint32_t reference_sample(PlanSpec& plan, const Sample& sample) {
    auto found = std::find_if(plan.samples.begin(), plan.samples.end(), [&](const Sample& s) {
        return sample.info.id.empty() ? s.pcm == sample.pcm : s.info.id == sample.info.id;
    });
    const auto index = uint32_t(found - plan.samples.begin());
    if (found == plan.samples.end()) {
        if (index >= max_samples) throw Error("capacity", "Too many distinct samples");
        plan.samples.push_back(sample);
    }
    return index;
}
// Lower patch-wide mixer destinations locally. These edges never enter the document.
Document mixer_graph(const Document& source) {
    Document d = source;
    for (const auto& [id, n] : d.nodes) {
        if (n.type != "mixer.channel") continue;
        const auto target = n.data.value("target", std::string("mixer-sum"));
        if (!target.empty()) {
            const auto eid = "@mixer " + id; // Spaces are reserved for compiler-owned identities.
            d.edges.emplace(eid, Edge{eid, id, "out", target, "in"});
        }
        if (n.type == "mixer.channel" && n.data.contains("sends"))
            for (const auto& [aux, tap] : n.data.at("sends").items()) {
                const auto eid = "@mixer send " + id + " " + aux;
                d.edges.emplace(eid, Edge{eid, id, tap.get<std::string>(), aux, "in"});
            }
    }
    return d;
}
// Preserve connection-ID order for fan-in sums. A backwards walk should visit
// each incoming wire once, even when a patch has thousands of unrelated wires.
struct Wiring {
    const Document& d;
    std::map<std::string, std::vector<const Edge*>> incoming;
    uint32_t remaining_ops{max_operations};
    std::map<std::string, Speech> speech;

    explicit Wiring(const Document& doc) : d(doc) {
        for (const auto& [id, n] : d.nodes) {
            incoming.try_emplace(id);
            if (n.type == "sequencer.speech") speech.emplace(id, compile_speech(n));
        }
        for (const auto& [id, e] : d.edges) incoming.at(e.to).push_back(&e);
    }

    // Include inaudible components. Feedback reads break same-block cycles.
    void check_cycles() const {
        struct Visit { const std::string& id; size_t next{}; };
        std::vector<Visit> stack;
        std::set<std::string> active, done;
        for (const auto& [id, n] : d.nodes) {
            if (done.contains(id)) continue;
            stack.push_back({id});
            active.insert(id);
            while (!stack.empty()) {
                auto& at = stack.back();
                const auto& edges = incoming.at(at.id);
                if (at.next == edges.size() || d.nodes.at(at.id).type == "feedback") {
                    active.erase(at.id);
                    done.insert(at.id);
                    stack.pop_back();
                    continue;
                }
                const auto& source = edges[at.next++]->from;
                if (done.contains(source)) continue;
                if (!active.insert(source).second) {
                    std::string message = "Routing cycle: ";
                    auto start = std::find_if(stack.begin(), stack.end(), [&](const Visit& v) { return v.id == source; });
                    for (; start != stack.end(); ++start) message += start->id + " -> ";
                    throw Error("cycle", message + source);
                }
                stack.push_back({source});
            }
        }
    }
};
// Trace audio ports through ordinary groups/effects to find channel-to-channel paths.
std::map<std::string, std::set<std::string>> mixer_upstream(const Wiring& wiring) {
    const auto& d = wiring.d;
    std::map<std::string, std::set<std::string>> result;
    for (const auto& [id, n] : d.nodes) if (n.type == "mixer.channel") {
        auto& sources = result[id];
        std::set<std::string> visited;
        std::vector<const Edge*> pending;
        auto input = [&](const std::string& target, const std::string& port) {
            for (const auto* edge : wiring.incoming.at(target))
                if (edge->input == port) pending.push_back(edge);
        };
        input(id, "in");
        while (!pending.empty()) {
            const auto& source = pending.back()->from;
            const auto& port = pending.back()->output;
            pending.pop_back();
            if (!visited.insert(source + "/" + port).second) continue;
            const auto& node = d.nodes.at(source);
            if (node.type == "mixer.channel") { sources.insert(source); continue; }
            if (node.type == "group") {
                for (const auto& [cid, c] : d.nodes)
                    if (c.parent == source && c.type == "group.output" && c.data.at("port") == port) input(cid, "in");
            } else if (node.type == "group.input") input(node.parent, node.data.at("port"));
            else if (node.type == "mixer.sendto") input(source, "in");
            else for (const auto& p : d.inputs(node)) if (p.kind == "signal") input(source, p.id);
        }
    }
    bool changed = true;
    while (changed) {
        changed = false;
        for (auto& [id, sources] : result) {
            auto expanded = sources;
            for (const auto& source : sources) {
                const auto& ancestors = result.at(source);
                expanded.insert(ancestors.begin(), ancestors.end());
            }
            changed |= expanded != sources;
            sources = std::move(expanded);
        }
    }
    return result;
}
uint64_t probe_key(const Document& d, const Edge& e) {
    return stable_key("wire/" + e.id + "/" + e.from + "/" + e.output + "/" + e.to + "/" + e.input +
                      "/" + std::to_string(d.nodes.at(e.from).incarnation) + "/" + std::to_string(d.nodes.at(e.to).incarnation));
}
class Builder {
    Wiring& wiring;
    uint32_t voices;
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
    std::map<std::string, std::set<std::string>> mixer_sources;
    uint32_t any_solo{UINT32_MAX};
    uint32_t butterworth_q{UINT32_MAX};

  public:
    Program program;
    Builder(Wiring& w, PlanSpec& p, const Assets& a, bool opt, std::map<std::string, uint32_t>& ids,
            std::string group = "root", std::map<std::string, std::pair<uint32_t, uint32_t>> ex = {})
        : wiring(w), voices(group == "root" ? 1u : w.d.nodes.at(group).data.value("voices", 16u)),
          d(w.d), plan(p), assets(a), optimize(opt), inside_instrument(group != "root"),
          scope(std::move(group)), external(std::move(ex)), instrument_ids(ids) {
        if (!inside_instrument) mixer_sources = mixer_upstream(wiring);
    }
    uint32_t mixer_op(const Node& n, Kernel kernel, std::initializer_list<uint32_t> inputs,
                      const std::string& key, uint32_t arg = 0) {
        Op op; op.kernel = kernel; op.key = parameter_key(n, key, 0); op.arg = arg;
        std::copy(inputs.begin(), inputs.end(), op.in.begin());
        return emit(op);
    }
    uint32_t scalar(const Node& n, const std::string& port) {
        auto s = input(n, port);
        if (s.size() != 1) throw Error("invalid_channel", "Mixer controls require mono signals: " + n.id + "/" + port);
        return s[0];
    }
    uint32_t gate(const Node& n) {
        auto mute = scalar(n, "mute");
        Op zero; zero.kernel = Kernel::constant;
        auto allowed = emit(zero), any = allowed;
        if (n.type == "mixer.channel") {
            if (any_solo == UINT32_MAX) {
                any_solo = any;
                for (const auto& [id, sources] : mixer_sources)
                    any_solo = mixer_op(n, Kernel::mixer_solo, {any_solo, scalar(d.nodes.at(id), "solo")}, "solo/any/" + id);
            }
            any = any_solo;
            for (const auto& [id, sources] : mixer_sources)
                if (id == n.id || sources.contains(n.id) || mixer_sources.at(n.id).contains(id))
                    allowed = mixer_op(n, Kernel::mixer_solo, {allowed, scalar(d.nodes.at(id), "solo")}, "solo/allowed/" + id);
        }
        return mixer_op(n, Kernel::mixer_gate, {mute, any, allowed}, "gate");
    }
    uint32_t emit(Op op) {
        if (voices > wiring.remaining_ops)
            throw Error("capacity", "Expanded operator capacity exceeded (root plus all voices)");
        wiring.remaining_ops -= voices;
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
        for (const auto* edge : wiring.incoming.at(n.id))
            if (edge->input == port) {
                const auto& e = *edge;
                auto signal = output(e.from, e.output);
                if (e.id.starts_with("@mixer send ")) {
                    const auto& channel = d.nodes.at(e.from);
                    const auto amount = scalar(channel, "send:" + n.id);
                    for (size_t c = 0; c < signal.size(); ++c)
                        signal[c] = mixer_op(channel, Kernel::mixer_send, {signal[c], amount}, "aux/" + n.id + "/" + std::to_string(c));
                }
                sources.push_back(std::move(signal));
            }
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
                // Gate needs a real falling edge. Zero pitch selects the root,
                // which a smoothed parameter would only approach asymptotically.
                if (n.type == "osc.output" || (n.type == "sample" && port != "rate")) op.arg = 1;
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
        // Resolve upstream outputs on a work list. Calling input() while emitting
        // a node then only looks up the already compiled signal in the cache.
        struct Work { std::string id, port; bool ready{}; };
        std::vector<Work> pending{{id, port}};
        while (!pending.empty()) {
            auto job = std::move(pending.back());
            pending.pop_back();
            const auto key = job.id + "/output/" + job.port;
            if (cache.contains(key)) continue;
            if (job.ready) {
                emit_output(job.id, job.port, key);
                visiting.erase(key);
                continue;
            }
            if (!visiting.insert(key).second)
                throw Error("cycle", "Zero-delay signal cycle at " + key);
            pending.push_back({job.id, job.port, true});
            auto require_input = [&](const std::string& target, const std::string& input) {
                const auto& edges = wiring.incoming.at(target);
                for (auto it = edges.rbegin(); it != edges.rend(); ++it)
                    if ((*it)->input == input) pending.push_back({(*it)->from, (*it)->output});
            };
            const auto& n = d.nodes.at(job.id);
            if (n.type == "group") {
                for (const auto& [cid, c] : d.nodes)
                    if (c.parent == n.id && c.type == "group.output" && c.data.at("port") == job.port)
                        require_input(cid, "in");
            } else if (n.type == "group.input") {
                if (n.parent != scope || !inside_instrument) require_input(n.parent, n.data.at("port"));
            } else if (n.type != "feedback" && !(n.type == "sample" && !n.data.contains("asset"))) {
                const auto ports = d.inputs(n);
                for (auto it = ports.rbegin(); it != ports.rend(); ++it)
                    if (it->kind == "signal" && !(n.type == "mixer.channel" && it->id.starts_with("send:")) &&
                        !(n.type == "vst3" && it->id != "in" && n.data.value("plugin", std::string()).empty()))
                        require_input(n.id, it->id);
            }
        }
        return cache.at(token);
    }
    void emit_output(const std::string& id, const std::string& port, const std::string& token) {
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
                inst.pitch_bend_range = n.data.value("pitchBendRange", 2.0f);
                for (const auto& p : d.inputs(n))
                    if (p.kind == "signal") {
                        auto s = input(n, p.id);
                        ext[p.id] = {uint32_t(inst.inputs.size()), uint32_t(s.size())};
                        inst.inputs.insert(inst.inputs.end(), s.begin(), s.end());
                    }
                if (inst.inputs.size() > max_channels)
                    throw Error("capacity", "Instrument external signals exceed 32 channels");
                Builder child(wiring, plan, assets, optimize, instrument_ids, id, ext);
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
                child.probes(int32_t(index));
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
        } else if (n.type == "vst3") {
            if (inside_instrument) throw Error("invalid_plugin", "VST3 must be outside instruments");
            auto audio = input(n, "in");
            if (audio.size() > 2) throw Error("invalid_plugin", "VST3 input must be mono or stereo");
            if (n.data.value("plugin", std::string()).empty()) {
                result = {audio[0], audio[audio.size() == 1 ? 0 : 1]};
            } else {
                if (plan.native_plugins.size() >= 32) throw Error("capacity", "At most 32 VST3 instances are supported");
                NativePluginSpec plugin;
                plugin.node = id;
                plugin.key = stable_key(id + ":" + std::to_string(n.incarnation));
                for (const auto& control : n.data.value("controls", Json::array())) {
                    const auto pid = control.at("id").get<uint32_t>();
                    auto signal = input(n, "p" + std::to_string(pid));
                    if (signal.size() != 1) throw Error("invalid_plugin", "VST3 parameter inputs must be mono");
                    plugin.parameters.emplace_back(pid, signal[0]);
                }
                const auto editor_values = n.data.value("parameterValues", Json::object());
                for (const auto& [key, value] : editor_values.items()) {
                    const auto pid = uint32_t(std::stoull(key));
                    if (std::none_of(plugin.parameters.begin(), plugin.parameters.end(),
                                     [pid](const auto& p) { return p.first == pid; })) {
                        Op op; op.kernel = Kernel::constant; op.value = value.get<float>();
                        plugin.parameters.emplace_back(pid, emit(op));
                    }
                }
                const auto index = uint32_t(plan.native_plugins.size());
                plan.native_plugins.push_back(std::move(plugin));
                for (uint32_t c = 0; c < 2; ++c) {
                    Op op; op.kernel = Kernel::native_plugin; op.arg = index; op.value = float(c);
                    op.key = parameter_key(n, "output", c);
                    op.in[0] = int32_t(audio[0]); op.in[1] = int32_t(audio[audio.size() == 1 ? 0 : 1]);
                    result.push_back(emit(op));
                }
            }
        } else if (n.type == "mixer.channel" || n.type == "mixer.sum" || n.type == "mixer.sendto") {
            auto audio = input(n, "in");
            if (audio.size() > 2) throw Error("invalid_channel", "Mixer audio must be mono or stereo: " + n.id);
            const auto gain = scalar(n, "gain");
            if (n.type == "mixer.sendto") {
                for (size_t c = 0; c < 2; ++c)
                    result.push_back(mixer_op(n, Kernel::mixer_level, {audio[c % audio.size()], gain}, "level/" + std::to_string(c)));
            } else {
                const auto audible = gate(n);
                const auto pan = n.type == "mixer.channel" ? scalar(n, "pan") : 0;
                Signal pre, out;
                for (uint32_t c = 0; c < 2; ++c) {
                    auto value = audio[c % audio.size()];
                    if (n.type == "mixer.channel")
                        value = mixer_op(n, Kernel::mixer_pan, {value, pan}, "pan/" + std::to_string(c), c + (audio.size() == 2 ? 2 : 0));
                    pre.push_back(mixer_op(n, Kernel::multiply, {value, audible}, "pre/" + std::to_string(c)));
                    out.push_back(mixer_op(n, Kernel::mixer_level, {pre.back(), gain}, "level/" + std::to_string(c)));
                }
                cache[n.id + "/output/pre"] = pre;
                cache[n.id + "/output/out"] = out;
                result = port == "pre" ? pre : out;
            }
        } else if (n.type == "midi.to_float") {
            Op op;
            op.kernel = Kernel::parameter;
            op.key = parameter_key(n, "output", 0);
            result.push_back(emit(op));
        } else if (n.type == "sequencer.wave") {
            const auto key = stable_key(n.id + ":" + std::to_string(n.incarnation));
            const auto lane = std::find_if(plan.waves.begin(), plan.waves.end(),
                                           [&](const auto& wave) { return wave.key == key; });
            for (uint32_t c = 0; c < 2; ++c) {
                Op op;
                op.kernel = Kernel::wave;
                op.arg = uint32_t(lane - plan.waves.begin());
                op.key = parameter_key(n, "wave", c);
                op.value = float(c);
                result.push_back(emit(op));
            }
        } else if (n.type == "automation" || n.type == "sequencer.speech") {
            const auto ordinary = n.type == "automation" ? compile_automation(n) : Automation{};
            const auto& lane = n.type == "automation" ? ordinary : wiring.speech.at(n.id).controls.at(port);
            for (uint32_t c = 0; c < lane.targets.size(); ++c) {
                Op op;
                op.kernel = Kernel::parameter;
                op.key = lane.targets[c];
                op.value = lane.idle.empty() ? lane.points.front().values[c] : lane.idle[c];
                result.push_back(emit(op));
            }
        } else if (n.type == "compressor" || n.type == "limiter") {
            auto audio = input(n, "in");
            auto detector = audio;
            if (n.type == "compressor")
                for (const auto* edge : wiring.incoming.at(n.id))
                    if (edge->input == "sidechain") {
                        detector = input(n, "sidechain");
                        break;
                    }
            auto emit_node = [&](Kernel kernel, std::initializer_list<uint32_t> ins, const std::string& key, uint32_t arg = 0) {
                Op op; op.kernel = kernel; op.key = parameter_key(n, key, 0); op.arg = arg;
                std::copy(ins.begin(), ins.end(), op.in.begin());
                return emit(op);
            };
            auto peak = emit_node(Kernel::max_abs, {detector[0], detector[0]}, "detector/0");
            for (size_t c = 1; c < detector.size(); ++c)
                peak = emit_node(Kernel::max_abs, {peak, detector[c]}, "detector/" + std::to_string(c));
            auto scalar = [&](const std::string& name) {
                auto values = input(n, name);
                if (values.size() != 1) throw Error("invalid_channel", "Linked dynamics controls require mono signals: " + name);
                return values.front();
            };
            uint32_t gain;
            uint32_t latency = 0;
            if (n.type == "compressor") {
                auto env = emit_node(Kernel::follower, {peak, scalar("attack"), scalar("release")}, "detector/envelope");
                gain = emit_node(Kernel::dynamics_curve, {env, scalar("threshold"), scalar("ratio"), scalar("knee")}, "gain");
                auto makeup = emit_node(Kernel::from_db, {scalar("makeup")}, "makeup");
                gain = emit_node(Kernel::multiply, {gain, makeup}, "gain/makeup");
            } else {
                latency = uint32_t(std::round(n.data.value("lookaheadMs", 5.0) * plan.sample_rate / 1000));
                gain = emit_node(Kernel::limiter_gain, {peak, scalar("ceiling"), scalar("release")}, "gain", latency);
            }
            Signal out;
            for (size_t c = 0; c < audio.size(); ++c) {
                auto value = audio[c];
                if (latency)
                    value = emit_node(Kernel::fixed_delay, {value}, "lookahead/" + std::to_string(c), latency + 1);
                value = emit_node(Kernel::multiply, {value, gain}, "audio/" + std::to_string(c));
                if (n.type == "limiter") {
                    auto ceiling = emit_node(Kernel::from_db, {scalar("ceiling")}, "ceiling/" + std::to_string(c));
                    value = emit_node(Kernel::clip, {value, ceiling}, "ceiling/clip/" + std::to_string(c));
                }
                out.push_back(value);
            }
            cache[n.id + "/output/out"] = out;
            cache[n.id + "/output/gain"] = {gain};
            result = port == "gain" ? Signal{gain} : out;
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
        } else if (n.type == "sample" && !n.data.contains("asset")) {
            Op silence;
            silence.kernel = Kernel::constant;
            result = {emit(silence)};
        } else if (n.type == "sample") {
            const std::string id = n.data.at("asset");
            auto it = assets.find(id);
            if (it == assets.end()) throw Error("missing_asset", "Missing sample asset: " + id);
            const auto& sample = it->second;
            const auto index = reference_sample(plan, sample);
            auto gate = input(n, "gate"), rate = input(n, "rate"), pitch = input(n, "pitch");
            // Legacy mono samples allowed independent gate/rate channels.
            if (pitch.size() != 1 || (!sample.info.id.empty() && (gate.size() != 1 || rate.size() != 1)))
                throw Error("invalid_channel", "Sampler gate, rate and pitch must be mono");
            SampleRegion region;
            region.sample = index;
            region.start = n.data.value("startFrame", 0u);
            region.end = n.data.value("endFrame", sample.info.frames);
            region.loop_start = n.data.value("loopStart", region.start);
            region.loop_end = n.data.value("loopEnd", region.end);
            const auto mode = n.data.value("mode", std::string("oneShot"));
            if (mode == "gated") region.mode = SampleMode::gated;
            if (mode == "loop") region.mode = SampleMode::loop;
            region.root_hz = 440.f * std::exp2((n.data.value("rootNote", 60.f) - 69) / 12);
            region.tuning = std::exp2(n.data.value("tuneCents", 0.f) / 1200);
            region.gain = n.data.value("gain", 1.f);
            const auto region_index = uint32_t(plan.sample_regions.size());
            plan.sample_regions.push_back(region);
            const auto width = std::max({gate.size(), rate.size(), size_t(sample.info.channels)});
            for (size_t c = 0; c < width; ++c) {
                Op op;
                op.kernel = Kernel::sample;
                op.arg = region_index;
                op.key = parameter_key(n, "sample/" + id, uint32_t(c));
                op.in[0] = gate[c % gate.size()];
                op.in[1] = rate[c % rate.size()];
                op.in[2] = pitch.front();
                if (sample.info.channels == 2) op.value = float(c);
                result.push_back(emit(op));
            }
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
            if (n.type == "reverb") width = std::max(width, size_t(2));
            for (uint32_t c = 0; c < width; ++c) {
                Op op;
                op.key = parameter_key(n, "output/" + port, c);
                for (size_t i = 0; i < inputs.size() && i < op.in.size(); ++i)
                    op.in[i] = inputs[i][c % inputs[i].size()];
                if (n.type == "add")
                    op.kernel = Kernel::add;
                else if (n.type == "multiply" || n.type == "gain")
                    op.kernel = Kernel::multiply;
                else if (n.type == "transport.beats") {
                    op.kernel = Kernel::transport_beats;
                    op.arg = port == "phase";
                } else if (n.type == "frac")
                    op.kernel = Kernel::frac;
                else if (n.type == "oscillator")
                    op.kernel =
                        n.data.value("wave", std::string("sine")) == "saw" ? Kernel::saw : Kernel::sine;
                else if (n.type == "noise")
                    op.kernel = Kernel::noise;
                else if (n.type == "noise.color") {
                    op.kernel = Kernel::colored_noise;
                    const auto color = n.data.value("color", std::string("white"));
                    op.arg = color == "pink" ? 1 : color == "brown" ? 2 : color == "blue" ? 3 : 0;
                }
                else if (n.type == "noise.dust") op.kernel = Kernel::dust;
                else if (n.type == "envelope.percussive") op.kernel = Kernel::percussion_envelope;
                else if (n.type == "resonator.string.stiff") { op.kernel = Kernel::stiff_string; op.arg = uint32_t(plan.sample_rate / 10) + 8; }
                else if (n.type == "oscillator.phase") op.kernel = Kernel::phase_oscillator;
                else if (n.type == "oscillator.wavetable") {
                    op.kernel = Kernel::wavetable;
                    WavetableSpec bank;
                    if (n.data.contains("frames")) bank.frames = n.data.at("frames").get<std::vector<HarmonicFrame>>();
                    else { bank.frames.resize(1); bank.frames[0][0] = 32767; }
                    auto found = std::find(plan.wavetables.begin(), plan.wavetables.end(), bank);
                    op.arg = uint32_t(found - plan.wavetables.begin());
                    if (found == plan.wavetables.end()) {
                        if (plan.wavetables.size() == 32) throw Error("capacity", "At most 32 distinct wavetable banks are supported");
                        plan.wavetables.push_back(std::move(bank));
                    }
                }
                else if (n.type == "adsr.curved") op.kernel = Kernel::curved_adsr;
                else if (n.type == "oscillator.morph") op.kernel = Kernel::morph_oscillator;
                else if (n.type == "exciter.burst") op.kernel = Kernel::burst;
                else if (n.type == "resonator.modal") { op.kernel = Kernel::modal_resonator; op.arg = n.data.value("modes", 8u); }
                else if (n.type == "pulse")
                    op.kernel = Kernel::pulse;
                else if (n.type == "adsr")
                    op.kernel = Kernel::adsr;
                else if (n.type == "filter.crossover") {
                    // LR4 cascades two identical Butterworth sections per band.
                    // Share Q so the renderer can reuse coefficients across both bands.
                    if (butterworth_q == UINT32_MAX) {
                        Op q;
                        q.kernel = Kernel::constant;
                        q.value = 0.70710678f;
                        butterworth_q = emit(q);
                    }
                    op.kernel = Kernel::svf;
                    op.arg = port == "high";
                    op.in[2] = butterworth_q;
                    Op first = op;
                    first.key = parameter_key(n, "stage1/" + port, c);
                    op.in[0] = emit(first);
                } else if (n.type == "filter.svf") {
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
                else if (n.type == "envelope.follow") { op.kernel = Kernel::follower; op.arg = n.data.value("mode", std::string("peak")) == "rms"; }
                else if (n.type == "slew") op.kernel = Kernel::slew;
                else if (n.type == "amplitude.toDb") op.kernel = Kernel::to_db;
                else if (n.type == "db.toAmplitude") op.kernel = Kernel::from_db;
                else if (n.type == "dynamics.curve") op.kernel = Kernel::dynamics_curve;
                else if (n.type == "saturator" || n.type == "wavefolder") { op.kernel = Kernel::saturator; op.arg = n.type == "wavefolder"; }
                else if (n.type == "dc.block") op.kernel = Kernel::dc_block;
                else if (n.type == "resonator.string") { op.kernel = Kernel::string_resonator; op.arg = uint32_t(plan.sample_rate / 20) + 4; }
                else if (n.type == "lfo") {
                    op.kernel = Kernel::lfo;
                    const auto wave = n.data.value("wave", std::string("sine"));
                    op.arg = wave == "triangle" ? 1 : wave == "saw" ? 2 : wave == "square" ? 3 : 0;
                }
                else if (n.type == "sample.hold") op.kernel = Kernel::sample_hold;
                else if (n.type == "random.smooth") op.kernel = Kernel::random_smooth;
                else if (n.type == "crossfade") op.kernel = Kernel::crossfade;
                else if (n.type == "filter.allpass") op.kernel = Kernel::allpass;
                else if (n.type == "reverb") { op.kernel = Kernel::reverb; op.arg = uint32_t(plan.sample_rate * .2) + 16; op.value = float(c); }
                else if (n.type == "audio.input") {
                    op.kernel = Kernel::audio_input;
                    op.arg = c;
                } else if (n.type == "note") {
                    if (!inside_instrument)
                        throw Error("invalid_note", "Note signals require an instrument group");
                    op.kernel = port == "pitch"  ? Kernel::note_pitch
                                : port == "gate" ? Kernel::note_gate
                                                 : Kernel::note_velocity;
                } else
                    throw Error("unsupported_node", "Cannot render node " + n.id + " of type " + n.type);
                result.push_back(emit(op));
            }
        }
        if (result.empty() || result.size() > max_channels)
            throw Error("invalid_signal", "Invalid output width: " + token);
        cache[token] = std::move(result);
    }
    void probes(int32_t instrument = -1) {
        for (const auto& [id, edge] : d.edges) {
            if (id.starts_with("@mixer ")) continue;
            const auto found = cache.find(edge.from + "/output/" + edge.output);
            if (found != cache.end())
                plan.probes.push_back({id, probe_key(d, edge), instrument, found->second, false, {}});
        }
        if (instrument == -1) for (const auto& [id, n] : d.nodes)
            if (n.type == "mixer.channel" || n.type == "mixer.sum" || n.type == "mixer.sendto")
                for (const auto& port : {std::string("in"), std::string("out")}) {
                    const auto found = cache.find(id + (port == "in" ? "/input/in" : "/output/out"));
                    if (found != cache.end()) plan.probes.push_back({"@mixer " + id + "/" + port,
                        parameter_key(n, "meter/" + port, 0), -1, found->second, false, {}});
                }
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
// The wiring has already passed cycle validation. Keep route order stable and
// avoid copying an entire recursion path at each merge or group boundary.
void trace_midi(const Wiring& wiring, const Edge& edge, Route initial, std::vector<Route>& out) {
    const auto& d = wiring.d;
    std::vector<std::pair<const Edge*, Route>> pending;
    pending.emplace_back(&edge, std::move(initial));
    while (!pending.empty()) {
        auto [wire, route] = std::move(pending.back());
        pending.pop_back();
        const auto& id = wire->from;
        const auto& n = d.nodes.at(id);
        std::string target = id, input = "in";
        if (n.type == "midi.input" || n.type == "sequencer" || n.type == "sequencer.speech" || n.type == "midi.note" ||
            n.type == "midi.chord" || n.type == "midi.arpeggiator") {
            auto source = route;
            source.source = stable_key(id + ":" + std::to_string(n.incarnation));
            std::reverse(source.steps.begin(), source.steps.end());
            out.push_back(std::move(source));
            if (out.size() > 512) throw Error("capacity", "Too many MIDI routes");
            if (n.type != "sequencer") continue;
        } else if (n.type == "group.input") {
            target = n.parent;
            input = n.data.at("port");
        } else if (n.type == "group" || n.type == "instrument") {
            for (const auto& [cid, c] : d.nodes)
                if (c.parent == id && c.type == "group.output" && c.data.at("port") == wire->output) {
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
        if (route.steps.size() > 32) throw Error("capacity", "MIDI route depth exceeds 32");
        const auto& edges = wiring.incoming.at(target);
        for (auto it = edges.rbegin(); it != edges.rend(); ++it)
            if ((*it)->input == input) pending.emplace_back(*it, route);
    }
}
} // namespace
PlanSpec compile(const Document& source, float sr, bool optimize, const Assets& assets, bool allow_missing_samples) {
    source.validate();
    auto d = mixer_graph(source);
    // A follower may receive the graph before the files. Silence just those
    // readers until register_sample rebuilds the plan, retaining the shared IDs.
    if (allow_missing_samples) {
        for (auto& [id, n] : d.nodes)
            if (n.type == "sample" && n.data.contains("asset") && !assets.contains(n.data.at("asset").get<std::string>()))
                n.data.erase("asset");
    }
    if (!std::isfinite(sr) || sr < 8000 || sr > 192000)
        throw Error("invalid_rate", "Sample rate must be 8000..192000");
    Wiring wiring(d);
    wiring.check_cycles();
    for (const auto& [id, n] : d.nodes) {
        if (n.type == "sample" && n.data.contains("asset")) {
            auto it = assets.find(n.data.at("asset").get<std::string>());
            if (it != assets.end()) {
                const auto frames = it->second.info.frames;
                if (n.data.value("endFrame", frames) > frames || n.data.value("loopEnd", frames) > frames ||
                    n.data.value("loopStart", n.data.value("startFrame", 0u)) >= frames)
                    throw Error("invalid_asset", "Sample region exceeds the source length");
            }
        }
    }
    PlanSpec p;
    p.sample_rate = sr;
    const auto& master = d.nodes.at("master");
    p.tempo = d.values(master, Port{"bpm", "signal", {120}})[0];
    p.revision = d.revision;
    // Include Live-only and unplaced patterns. The renderer never needs to
    // allocate, decode or consult the asset store at a launch boundary.
    for (const auto& [id, node] : d.nodes) {
        if (node.type != "sequencer.wave") continue;
        auto lane = compile_wave_bank(node);
        for (size_t i = 0; i < lane.patterns.size(); ++i) {
            const std::string asset = node.data.at("patterns").at(i).at("asset");
            auto it = assets.find(asset);
            if (it == assets.end()) {
                if (allow_missing_samples) continue;
                throw Error("missing_asset", "Missing Wave sample: " + asset);
            }
            if (lane.patterns[i].end > it->second.info.frames)
                throw Error("invalid_asset", "Wave region exceeds the source length");
            lane.patterns[i].sample = reference_sample(p, it->second);
        }
        p.waves.push_back(std::move(lane));
    }
    std::map<std::string, uint32_t> instruments;
    Builder b(wiring, p, assets, optimize, instruments);
    std::map<std::string, uint32_t> midi_processors;
    for (const auto& [id, n] : d.nodes) {
        if (n.type != "midi.note" && n.type != "midi.to_float" && n.type != "midi.chord" && n.type != "midi.arpeggiator") continue;
        if (p.midi_processors.size() >= 128) throw Error("capacity", "Too many MIDI processors");
        MidiProcessor processor;
        processor.source = stable_key(id + ":" + std::to_string(n.incarnation));
        if (n.type == "midi.note") {
            processor.kind = MidiProcessorKind::note;
            processor.channel = n.data.value("channel", 0);
        } else if (n.type == "midi.to_float") {
            processor.kind = MidiProcessorKind::control;
            processor.target = parameter_key(n, "output", 0);
            processor.channel = n.data.value("channel", -1);
            processor.controller = n.data.value("controller", 1);
            const auto mode = n.data.value("mode", std::string("cc"));
            processor.mode = mode == "note" ? 1 : mode == "velocity" ? 2 : mode == "gate" ? 3 : mode == "pitchbend" ? 4 : mode == "pressure" ? 5 : 0;
        } else if (n.type == "midi.chord") {
            processor.kind = MidiProcessorKind::chord;
            processor.intervals = n.data.value("intervals", std::vector<int32_t>{0, 4, 7});
        } else {
            processor.kind = MidiProcessorKind::arpeggiator;
            processor.octaves = n.data.value("octaves", 1u);
            const auto direction = n.data.value("direction", std::string("up"));
            processor.mode = direction == "down" ? 1 : direction == "updown" ? 2 : 0;
        }
        size_t input_index = 0;
        for (const auto& port : d.inputs(n)) if (port.kind == "signal") {
            const auto signal = b.input(n, port.id);
            if (signal.size() != 1) throw Error("invalid_midi", "MIDI generator controls must be mono");
            processor.inputs[input_index++] = int32_t(signal[0]);
        }
        midi_processors[id] = uint32_t(p.midi_processors.size());
        p.midi_processors.push_back(std::move(processor));
    }
    std::vector<Signal> sinks;
    // Additional audio.output nodes remain available as additive output sinks.
    if (master.parameters.contains("audio") || std::any_of(d.edges.begin(), d.edges.end(), [](const auto& pair) {
            return pair.second.to == "master" && pair.second.input == "audio";
        }))
        sinks.push_back(b.input(master, "audio"));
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
    p.bpm = int32_t(b.input(master, "bpm")[0]);
    // Mixer channels are observable processors, including channels with main output disabled.
    // Building them also validates hidden routes in disconnected parts of the graph.
    for (const auto& [id, n] : d.nodes)
        if (n.type.starts_with("mixer.") || n.type == "vst3") (void)b.output(id, "out");
    for (const auto& [id, n] : d.nodes) {
        if (n.type != "osc.output" || !n.data.value("enabled", false)) continue;
        if (p.osc_outputs.size() >= 64) throw Error("capacity", "At most 64 enabled OSC outputs are supported");
        const auto trigger = b.input(n, "trigger");
        if (trigger.size() != 1) throw Error("invalid_graph", "OSC trigger must be mono");
        p.osc_outputs.push_back({osc_output_key(n), b.input(n, "value"), trigger[0],
            uint32_t(std::ceil(sr / n.data.value("rate", 60.0))), n.data.value("mode", std::string("continuous")) == "trigger"});
    }
    b.finish_feedback();
    b.probes();
    p.root = std::move(b.program);
    for (const auto& [id, n] : d.nodes) {
        int32_t instrument = -1;
        uint64_t endpoint = 0;
        if (n.type == "vst3") {
            for (size_t i = 0; i < p.native_plugins.size(); ++i) if (p.native_plugins[i].node == id) {
                Route route; route.native_plugin = int32_t(i);
                for (const auto* e : wiring.incoming.at(id))
                    if (e->input == "midi") trace_midi(wiring, *e, route, p.routes);
            }
            continue;
        }
        if (midi_processors.contains(id)) {
            Route route;
            route.processor = int32_t(midi_processors.at(id));
            for (const auto* e : wiring.incoming.at(id))
                if (e->input == "in") trace_midi(wiring, *e, route, p.routes);
            continue;
        } else if (n.type == "instrument" && instruments.contains(id))
            instrument = instruments.at(id);
        else if (n.type == "midi.output")
            endpoint = stable_key(id + ":" + std::to_string(n.incarnation));
        else if (n.type == "sequencer.speech") {
            auto& speech = wiring.speech.at(id);
            p.sequences.push_back(std::move(speech.sequence));
            for (auto& [port, lane] : speech.controls) p.automation.push_back(std::move(lane));
            continue;
        } else if (n.type == "sequencer") {
            p.sequences.push_back(compile_sequence(n));
            for (const auto* e : wiring.incoming.at(id))
                if (e->input == "in")
                    trace_midi(wiring, *e, Route{0, -1, 0, {}, p.sequences.back().source}, p.routes);
            continue;
        } else if (n.type == "automation") {
            if (n.data.value("enabled", true))
                p.automation.push_back(compile_automation(n));
            continue;
        } else
            continue;
        for (const auto* e : wiring.incoming.at(id))
            if (e->input == (instrument >= 0 ? "midi" : "in"))
                trace_midi(wiring, *e, Route{0, instrument, endpoint, {}}, p.routes);
    }
    size_t probe_routes = 0;
    for (const auto& [id, edge] : d.edges) {
        const auto ports = d.outputs(d.nodes.at(edge.from));
        auto port = std::find_if(ports.begin(), ports.end(), [&](const Port& p) { return p.id == edge.output; });
        if (port != ports.end() && port->kind == "midi") {
            ProbeSpec probe{id, probe_key(d, edge), -1, {}, true, {}};
            trace_midi(wiring, edge, {}, probe.routes);
            probe_routes += probe.routes.size();
            // Monitoring cannot make an otherwise valid DSP graph exceed capacity.
            if (probe_routes > 8192) probe.routes.clear();
            p.probes.push_back(std::move(probe));
        }
    }
    if (p.probes.size() > max_probes) throw Error("capacity", "Too many connection probes");
    return p;
}
Json describe_plan(const PlanSpec& p, bool share_work) {
    uint64_t sample_bytes = 0;
    for (const auto& sample : p.samples) sample_bytes += sample.info.bytes();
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
            {"sampleCount", p.samples.size()},
            {"sampleBytes", sample_bytes},
            {"implicitAdds", p.implicit_adds},
            {"instruments", p.instruments.size()},
            {"nativePlugins", p.native_plugins.size()},
            {"oscOutputs", p.osc_outputs.size()},
            {"midiRoutes", p.routes.size()},
            {"automationLanes", p.automation.size()},
            {"waveLanes", p.waves.size()},
            {"sharedParameters", shared},
            {"sharedVoiceOperators", shared_calls},
            {"sharedCoefficientSets", coefficients},
            {"expandedOperators", expanded},
            {"renderCalls", calls},
            {"sampleRate", p.sample_rate}};
}
} // namespace sqrctl
