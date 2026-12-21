#include "sqrctl/engine.hpp"
#include "sqrctl/native_plugins.hpp"
#include "sqrctl/monitor.hpp"
#include "sqrctl/preset.hpp"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>

namespace sqrctl {
namespace {
Json event_json(const Event& e) {
    return {{"kind", uint32_t(e.kind)},
            {"frame", std::to_string(e.frame)},
            {"source", std::to_string(e.source)},
            {"origin", std::to_string(e.origin)},
            {"key", std::to_string(e.key)},
            {"value", e.value},
            {"data", e.data},
            {"revision", std::to_string(e.revision)},
            {"barrier", std::to_string(e.barrier)}};
}
std::string method(const Json& r) {
    if (!r.is_object() || r.value("v", 0) != 1 || r.value("kind", std::string()) != "request" ||
        !r.contains("requestId") || !r["requestId"].is_string() ||
        r["requestId"].get<std::string>().size() > 128)
        throw Error("invalid_message", "Expected v1 request with string requestId");
    return r.at("method");
}
bool local_method(const std::string& m) {
    return m == "hello" || m == "types" || m == "snapshot" || m == "subscribe" || m == "unsubscribe" ||
           m == "status" || m == "plan" || m == "asset.put" || m == "monitor.read" || m == "osc.output.status";
}
bool local_performance(const std::string& m) {
    return m == "transport" || m == "midi.send" || m == "midi.note" || m == "midi.control" || m == "parameter.schedule" ||
           m.starts_with("sequencer.");
}
bool only_metadata_changed(const Document& before, const Document& after) {
    auto without_metadata = [](const Document& document) {
        auto value = document.json();
        value.erase("revision");
        for (auto& node : value["nodes"])
            node.erase("metadata");
        return value;
    };
    return without_metadata(before) == without_metadata(after);
}
bool parameter_changes(const Document& before, const Document& after, std::vector<Event>& events) {
    auto structure = [](const Document& document) {
        auto value = document.json();
        value.erase("revision");
        for (auto& node : value["nodes"]) { node.erase("metadata"); node.erase("parameters"); }
        return value;
    };
    if (structure(before) != structure(after)) return false;
    for (const auto& [id, next] : after.nodes) {
        const auto& old = before.nodes.at(id);
        if (old.parameters == next.parameters) continue;
        if (next.data.value("immutable", false) || next.type == "group.input") return false;
        for (const auto& port : after.inputs(next)) {
            if (port.kind != "signal") continue;
            const auto a = before.values(old, port), b = after.values(next, port);
            if (a.size() != b.size()) return false;
            for (uint32_t channel = 0; channel < b.size(); ++channel) if (a[channel] != b[channel]) {
                Event event;
                event.kind = EventKind::parameter;
                event.key = parameter_key(next, port.id, channel);
                event.value = b[channel];
                event.revision = after.revision;
                events.push_back(event);
            }
        }
    }
    return true;
}
bool only_sequences_changed(const Document& before, const Document& after) {
    auto structure = [](const Document& document) {
        auto value = document.json();
        value.erase("revision");
        for (auto& node : value["nodes"]) {
            node.erase("metadata");
            if (node.at("type") == "sequencer") node.erase("data");
            // Pitches, velocities and chord edits do not affect the shared
            // speech curves. Preserve the distinction from legacy syllables.
            if (node.at("type") == "sequencer.speech" && node.at("data").contains("patterns"))
                for (auto& pattern : node["data"]["patterns"])
                    if (pattern.contains("notes")) pattern["notes"] = Json::array();
        }
        return value;
    };
    return structure(before) == structure(after);
}
} // namespace
Json monitor_read(Renderer* renderer, const Json& params, const std::string& session) {
    if (!renderer) return {{"available", false}, {"reason", "This server has no active audio renderer."}};
    const auto ids = params.value("edges", std::vector<std::string>{});
    const auto selected = params.value("scope", std::string());
    if (ids.size() > monitor_edges || selected.size() > 256 ||
        std::any_of(ids.begin(), ids.end(), [](const auto& id) { return id.size() > 256; }))
        throw Error("capacity", "Monitor supports up to 256 connections");
    const auto result = renderer->monitor().read(session, ids, selected, renderer->frame());
    Json edges = Json::array();
    for (const auto& edge : result.edges) {
        const auto& p = edge.probe;
        const auto& m = edge.reading;
        edges.push_back({{"id", p.id}, {"kind", p.midi ? "midi" : "signal"},
                         {"available", !p.channels.empty() || !p.routes.empty()}, {"ready", edge.ready},
                         {"channels", p.channels.size()}, {"voice", p.instrument >= 0},
                         {"peak", m.peak}, {"rms", m.rms}, {"value", m.value},
                         {"peaks", m.peaks}, {"rmsChannels", m.rms_channels}, {"clips", m.clips},
                         {"events", m.events}, {"message", m.message}});
    }
    Json scope = nullptr, midi = nullptr;
    if (result.scope && result.scope->midi) {
        const auto& s = *result.scope;
        Json events = Json::array();
        for (uint32_t i = 0; i < s.event_count; ++i) {
            const auto& e = s.events[i];
            events.push_back({{"sequence", s.total - s.event_count + i + 1}, {"time", double(e.frame) / s.sample_rate},
                              {"message", e.message}, {"source", std::to_string(e.source)}, {"origin", std::to_string(e.origin)}});
        }
        midi = {{"id", selected}, {"generation", std::to_string(s.key) + ":" + std::to_string(s.generation)},
                {"time", double(result.frame) / s.sample_rate}, {"total", s.total}, {"events", std::move(events)}};
    }
    if (result.scope && result.scope->count) {
        const auto& s = *result.scope;
        Json samples = Json::array();
        for (uint32_t c = 0; c < s.channels; ++c) {
            Json channel = Json::array();
            for (uint32_t i = 0; i < s.count; ++i)
                channel.push_back(std::round(double(s.samples[c][i]) * 1e6) / 1e6);
            samples.push_back(std::move(channel));
        }
        scope = {{"id", selected}, {"sampleRate", s.sample_rate}, {"samples", std::move(samples)}};
    }
    return {{"available", true}, {"frame", std::to_string(result.frame)}, {"limited", result.limited},
            {"edges", std::move(edges)}, {"scope", std::move(scope)}, {"midi", std::move(midi)}};
}
Engine::Engine(EngineConfig config) : config_(config) {
    if (config.outbox_limit < 4 || config.outbox_limit > 4096)
        throw Error("capacity", "Outbox limit must be 4..4096");
    static std::atomic<uint64_t> counter{};
    epoch_ = std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + "-" +
             std::to_string(++counter);
    if (config.render)
        renderer_ = std::make_unique<Renderer>();
    if (config.render && !config.follower)
        native_plugins_ = make_native_plugins(config.sample_rate);
    if (!config.follower)
        prepare();
}
Engine::~Engine() {
    // Plugin instances must release their module/controller while the host is alive.
    renderer_.reset();
}
void Engine::attach_osc_output(std::unique_ptr<OscOutputHost> host) {
    if (!renderer_ || config_.follower || !host || osc_output_)
        throw Error("unavailable", "OSC output requires an unattached native renderer");
    renderer_->enable_osc_output();
    osc_output_ = std::move(host);
}
void Engine::prepare_plugins(PlanSpec& spec, const Document& doc) {
    if (spec.native_plugins.empty()) return;
    if (!native_plugins_) throw Error("unavailable", "VST3 requires a native Windows engine with audio rendering enabled");
    native_plugins_->prepare(spec, doc);
}
void Engine::send(const std::string& id, Json message) {
    if (relay_owners_.contains(id)) {
        const auto owner = relay_owners_.at(id);
        send(owner.first, {{"v", 1},
                           {"kind", "event"},
                           {"event", "relay.event"},
                           {"client", owner.second},
                           {"message", std::move(message)}});
        return;
    }
    auto& s = sessions_[id];
    if (s.outbox.size() >= config_.outbox_limit) {
        s.outbox.clear();
        s.subscriptions.clear();
        s.outbox.push_back(
            {{"v", 1}, {"kind", "event"}, {"event", "resync_required"}, {"reason", "subscriber_capacity"}});
        return;
    }
    s.outbox.push_back(std::move(message));
}
void Engine::runtime_event(Event e) {
    if (renderer_ && !renderer_->enqueue(e))
        throw Error("capacity", "Runtime event queue full");
    if (!renderer_)
        send("@runtime", {{"v", 1}, {"kind", "event"}, {"event", "runtime.event"}, {"data", event_json(e)}});
}
void Engine::register_sample(Sample sample) {
    const auto& info = sample.info;
    if (!info.valid() || (renderer_ && !sample.pcm) ||
        (sample.pcm && sample.pcm->size() != info.bytes() / sizeof(float)))
        throw Error("invalid_asset", "Invalid sample descriptor or data");
    if (auto existing = assets_.find(info.id); existing != assets_.end()) {
        if (existing->second.info != info) throw Error("conflict", "Asset IDs are immutable");
        return;
    }
    uint64_t bytes = info.bytes();
    size_t count = 1;
    for (const auto& [id, s] : assets_)
        if (!s.info.id.empty()) { bytes += s.info.bytes(); ++count; }
    if (bytes > sample_budget || count > max_samples) throw Error("capacity", "Sample store full");
    const auto id = info.id;
    assets_.emplace(id, std::move(sample));
    retry_assets();
}
bool Engine::release_sample(const std::string& id) {
    auto it = assets_.find(id);
    if (it == assets_.end() || it->second.info.id.empty()) return false;
    if (document_.sample_dependencies().contains(id)) return false;
    if (renderer_) renderer_->collect();
    if (it->second.pcm.use_count() > 1) return false;
    assets_.erase(it);
    return true;
}
void Engine::retry_assets() {
    if (!config_.follower || !synchronized_) return;
    try {
        prepare();
    } catch (const std::exception& error) {
        send("@runtime", {{"v", 1}, {"kind", "event"}, {"event", "runtime.error"},
                          {"message", error.what()}, {"revision", std::to_string(document_.revision)}});
    }
}
void Engine::prepare() {
    auto spec = compile(document_, config_.sample_rate, config_.optimize, assets_, config_.follower);
    prepare_plugins(spec, document_);
    auto prepared = std::make_unique<PreparedPlan>(spec, config_.optimize, !renderer_);
    last_plan_ = describe_plan(spec, config_.optimize);
    plan_bytes_ = spec.native_plugins.empty() ? encode_plan(spec) : std::vector<uint8_t>{};
    plan_dirty_ = false;
    structure_revision_ = document_.revision;
    if (renderer_)
        renderer_->submit(std::move(prepared));
    else
        send("@runtime", {{"v", 1},
                          {"kind", "event"},
                          {"event", "runtime.plan"},
                          {"revision", std::to_string(document_.revision)}});
}
const std::vector<uint8_t>& Engine::plan_bytes() {
    for (const auto& [id, node] : document_.nodes)
        if (node.type == "vst3" && !node.data.value("plugin", std::string()).empty())
            throw Error("unavailable", "VST3 cannot be exported to a portable render plan");
    if (plan_dirty_) {
        auto spec = compile(document_, config_.sample_rate, config_.optimize, assets_, config_.follower);
        plan_bytes_ = encode_plan(spec);
        plan_dirty_ = false;
    }
    return plan_bytes_;
}
std::vector<uint8_t> Engine::preview_plan(uint64_t revision, const Json& operations) const {
    if (revision != document_.revision || (config_.follower && !synchronized_))
        throw Error("conflict", "The patch changed. Choose a preset again.");
    Document candidate = document_;
    if (!operations.empty()) {
        candidate.apply(operations, "@preview");
        candidate.validate();
    }
    auto spec = compile(candidate, config_.sample_rate, config_.optimize, assets_, config_.follower);
    // Let the renderer migrate held notes across a one-for-one voice change.
    // Only the voice owner is shared. The preset's DSP has its own state,
    // and the renderer still checks that MIDI routing is identical.
    if (!operations.empty()) {
        const auto changed_voice = [](const Document& a, const Document& b) -> const Node* {
            const Node* found = nullptr;
            for (const auto& [id, n] : a.nodes) {
                if (n.type != "instrument" || b.nodes.contains(id)) continue;
                if (found) return nullptr;
                found = &n;
            }
            return found;
        };
        const auto* old = changed_voice(document_, candidate);
        const auto* fresh = changed_voice(candidate, document_);
        if (old && fresh) {
            const auto key = stable_key(fresh->id + ":" + std::to_string(fresh->incarnation));
            for (auto& instrument : spec.instruments)
                if (instrument.key == key)
                    instrument.key = stable_key(old->id + ":" + std::to_string(old->incarnation));
        }
    }
    // Parameter and note edits can advance the document without replacing the
    // graph. Subsequent sequence updates still target its original barrier.
    spec.revision = structure_revision_;
    return encode_plan(spec);
}
bool Engine::update_sequences(const Document& candidate) {
    if (!only_sequences_changed(document_, candidate)) return false;
    auto update = std::make_unique<SequenceUpdate>();
    update->revision = candidate.revision;
    update->barrier = structure_revision_;
    for (const auto& [id, node] : candidate.nodes) {
        if (node.type == "sequencer") update->sequences.push_back(compile_sequence(node));
        if (node.type == "sequencer.speech") update->sequences.push_back(compile_speech(node).sequence);
    }
    validate_sequences(update->sequences);
    if (renderer_) renderer_->submit_sequences(std::move(update));
    else {
        // Only compiled note data crosses to the browser renderer. No DSP,
        // sample assets, monitor setup or graph preparation is involved.
        PlanSpec payload;
        payload.revision = candidate.revision;
        payload.sequences = std::move(update->sequences);
        sequence_bytes_ = encode_plan(payload);
        send("@runtime", {{"v", 1}, {"kind", "event"}, {"event", "runtime.sequences"},
                          {"revision", std::to_string(candidate.revision)},
                          {"barrier", std::to_string(structure_revision_)}});
    }
    plan_dirty_ = true;
    return true;
}
void Engine::commit(Document candidate) {
    candidate.revision = document_.revision + 1;
    candidate.validate();
    if (update_sequences(candidate)) {
        document_ = std::move(candidate);
        publish();
        return;
    }
    auto spec = compile(candidate, config_.sample_rate, config_.optimize, assets_);
    prepare_plugins(spec, candidate);
    auto prepared = std::make_unique<PreparedPlan>(spec, config_.optimize, !renderer_);
    auto bytes = spec.native_plugins.empty() ? encode_plan(spec) : std::vector<uint8_t>{};
    auto info = describe_plan(spec, config_.optimize);
    document_ = std::move(candidate);
    last_plan_ = std::move(info);
    plan_bytes_ = std::move(bytes);
    plan_dirty_ = false;
    structure_revision_ = document_.revision;
    if (renderer_)
        renderer_->submit(std::move(prepared));
    else
        send("@runtime", {{"v", 1},
                          {"kind", "event"},
                          {"event", "runtime.plan"},
                          {"revision", std::to_string(document_.revision)}});
    publish();
}
Json Engine::projection(const Subscription& s) const {
    if (s.target == "root" && s.recursive && !s.node_only)
        return document_.json();
    Json result = {{"nodes", Json::object()}, {"connections", Json::object()}, {"external", Json::object()}};
    auto doc = document_.json();
    std::set<std::string> selected;
    for (const auto& n : doc["nodes"]) {
        std::string id = n["id"];
        if (id == s.target ||
            (!s.node_only && (s.recursive ? document_.descendant(id, s.target) : n["parent"] == s.target))) {
            selected.insert(id);
            result["nodes"][id] = n;
        }
    }
    for (const auto& e : doc["connections"]) {
        std::string from = e["from"], to = e["to"];
        if (selected.contains(from) || selected.contains(to)) {
            result["connections"][e["id"].get<std::string>()] = e;
            for (const auto& id : {from, to})
                if (!selected.contains(id)) {
                    const auto& n = document_.nodes.at(id);
                    result["external"][id] = {
                        {"id", id}, {"type", n.type}, {"name", n.name}, {"parent", n.parent}};
                }
        }
    }
    return result;
}
void Engine::publish() {
    for (auto& [session, state] : sessions_) {
        std::erase_if(state.virtual_notes, [&](const auto& entry) {
            const auto node = document_.nodes.find(entry.first);
            return node == document_.nodes.end() || node->second.incarnation != entry.second.first;
        });
        std::erase_if(state.control_targets, [&](const auto& entry) {
            const auto node = document_.nodes.find(entry.first);
            return node == document_.nodes.end() || node->second.incarnation != entry.second;
        });
    }
    for (auto& [session, s] : sessions_) {
        std::vector<std::string> remove;
        std::vector<Json> messages;
        for (auto& [id, sub] : s.subscriptions) {
            if (!document_.nodes.contains(sub.target)) {
                messages.push_back({{"v", 1},
                                    {"kind", "event"},
                                    {"event", "state.removed"},
                                    {"subscriptionId", id},
                                    {"sequence", std::to_string(++sub.sequence)},
                                    {"epoch", config_.follower ? upstream_epoch_ : epoch_},
                                    {"revision", std::to_string(document_.revision)}});
                remove.push_back(id);
                continue;
            }
            auto fresh = projection(sub);
            if (fresh == sub.projection)
                continue;
            auto patch = Json::diff(sub.projection, fresh);
            sub.projection = std::move(fresh);
            messages.push_back({{"v", 1},
                                {"kind", "event"},
                                {"event", "state.changed"},
                                {"subscriptionId", id},
                                {"sequence", std::to_string(++sub.sequence)},
                                {"epoch", config_.follower ? upstream_epoch_ : epoch_},
                                {"revision", std::to_string(document_.revision)},
                                {"patch", std::move(patch)}});
        }
        for (const auto& id : remove)
            s.subscriptions.erase(id);
        for (auto& m : messages)
            send(session, std::move(m));
    }
}
Json Engine::execute(const std::string& session, const Json& request) {
    const auto m = method(request);
    const auto& p = request.value("params", Json::object());
    const auto take_state = take_.value("state", std::string());
    if ((take_state == "pending" || take_state == "recording" || take_state == "finishing") &&
        (m == "transaction" || m == "document.load" || m == "preset.instantiate" ||
         m == "parameter.schedule"))
        throw Error("recording", "Finish recording before editing the patch or parameters");
    if (m == "relay") {
        std::string client = p.at("client");
        if (client.empty() || client.size() > 128 || client.find_first_of("/@") != std::string::npos)
            throw Error("invalid_session", "Invalid relay client ID");
        const auto& inner = p.at("request");
        auto inner_method = method(inner);
        if (inner_method == "relay" || local_method(inner_method))
            throw Error("invalid_relay", "Only edit/device/transport requests may be relayed");
        const auto scoped = "@relay/" + session + "/" + client;
        if (!relay_owners_.contains(scoped) && relay_owners_.size() >= 128)
            throw Error("capacity", "Relay session capacity exceeded");
        relay_owners_[scoped] = {session, client};
        sessions_.try_emplace(scoped);
        return execute(scoped, inner);
    }
    if (m == "session.close") {
        disconnect(session);
        return Json::object();
    }
    if (m == "vst3.list" || m == "vst3.describe") {
        if (!native_plugins_) throw Error("unavailable", "VST3 requires a native Windows engine with audio rendering enabled");
        return m == "vst3.list" ? native_plugins_->list() : native_plugins_->describe(p.at("id"));
    }
    if (m.starts_with("vst3.editor.")) {
        if (!native_plugins_) throw Error("unavailable", "VST3 editors require a native Windows audio engine");
        if ((take_state == "pending" || take_state == "recording" || take_state == "finishing") && m == "vst3.editor.input")
            throw Error("recording", "Finish recording before editing plugin parameters");
        return native_plugins_->editor(session, m.substr(12), p, document_);
    }
    if (m == "hello")
        return {{"protocol", 1},
                {"osc", {{"output", osc_output_ != nullptr}}},
                {"plugins", {{"vst3", native_plugins_ != nullptr}, {"vst3Editor", native_plugins_ != nullptr}}},
                {"audio", {{"live", renderer_ != nullptr}}},
                {"presetFormats", {1}},
                {"role", config_.follower ? "slave" : "master"},
                {"epoch", config_.follower ? upstream_epoch_ : epoch_},
                {"revision", std::to_string(document_.revision)},
                {"samples", {{"bytes", sample_budget}, {"count", max_samples}}},
                {"limits",
                 {{"requestBytes", max_request_bytes}, {"presetBytes", max_preset_bytes},
                  {"channels", max_channels}, {"operators", max_operations}, {"probes", max_probes}}}};
    if (m == "preset.capture")
        return capture_preset(document_, p);
    if (m == "preset.validate")
        return validate_preset(p.at("preset"), config_.sample_rate);
    if (m == "preset.instantiate") {
        if (p.contains("expectedRevision") && p.at("expectedRevision") != std::to_string(document_.revision))
            throw Error("conflict", "Document revision changed");
        (void)validate_preset(p.at("preset"), config_.sample_rate);
        auto insertion = insert_preset(document_, p.at("preset"), p);
        commit(std::move(insertion.document));
        insertion.result["revision"] = std::to_string(document_.revision);
        return insertion.result;
    }
    if (m.starts_with("sequencer."))
        return sequence_request(m, p);
    if (m == "types") {
        Json result = Json::array();
        for (const auto& [type, desc] : registry()) {
            if (type == "vst3" && !native_plugins_) continue;
            Json in = Json::array(), out = Json::array();
            for (const auto& port : desc.inputs)
                in.push_back({{"id", port.id}, {"kind", port.kind}, {"default", port.defaults}});
            for (const auto& port : desc.outputs)
                out.push_back({{"id", port.id}, {"kind", port.kind}});
            result.push_back({{"type", type},
                              {"version", node_type_version(type)},
                              {"inputs", in},
                              {"outputs", out}});
        }
        return result;
    }
    if (m == "snapshot")
        return document_.json();
    if (m == "status")
        return {{"revision", std::to_string(document_.revision)},
                {"activeRevision",
                 renderer_ ? Json(std::to_string(renderer_->active_revision())) : Json(nullptr)},
                {"frame", renderer_ ? Json(std::to_string(renderer_->frame())) : Json(nullptr)},
                {"beat", renderer_ ? Json(renderer_->beat()) : Json(nullptr)},
                {"tempo", renderer_ ? Json(renderer_->tempo()) : Json(nullptr)},
                {"playing", renderer_ ? Json(renderer_->playing()) : Json(nullptr)},
                {"droppedEvents", renderer_ ? renderer_->dropped_events() : 0},
                {"sequencing",
                 {{"lanes", performance_state_},
                  {"take", take_.empty() ? Json(nullptr)
                                         : Json{{"id", take_.at("id")},
                                                {"state", take_.at("state")},
                                                {"mode", take_.at("mode")},
                                                {"incomplete", take_.value("incomplete", false)}}}}},
                {"synchronized", config_.follower ? synchronized_ : true}};
    if (m == "plan")
        return last_plan_;
    if (m == "osc.output.status") {
        if (osc_output_) return osc_output_->status(document_, *renderer_);
        return {{"available", false}, {"reason", "OSC output requires a live native host."}};
    }
    if (m == "monitor.read")
        return monitor_read(renderer_.get(), p, session);
    if (m == "subscribe") {
        if (sessions_.at(session).subscriptions.size() >= 64)
            throw Error("capacity", "Subscription limit reached");
        auto target = p.at("target");
        std::string id = target.at("id"), kind = target.at("kind");
        if (!document_.nodes.contains(id))
            throw Error("not_found", "Subscription target does not exist");
        if (kind != "node" && kind != "group" && kind != "document")
            throw Error("invalid_target", "Unknown subscription target kind");
        if (kind != "node" && document_.nodes.at(id).type != "group" &&
            document_.nodes.at(id).type != "instrument")
            throw Error("invalid_target", "Target is not a group");
        Subscription sub;
        sub.id = "s-" + std::to_string(++subscription_counter_);
        sub.target = id;
        sub.node_only = kind == "node";
        sub.recursive = p.value("recursive", kind == "document");
        sub.projection = projection(sub);
        sessions_.at(session).subscriptions[sub.id] = sub;
        send(session, {{"v", 1},
                       {"kind", "event"},
                       {"event", "state.snapshot"},
                       {"subscriptionId", sub.id},
                       {"sequence", "0"},
                       {"epoch", config_.follower ? upstream_epoch_ : epoch_},
                       {"revision", std::to_string(document_.revision)},
                       {"document", sub.projection}});
        return {{"subscriptionId", sub.id}};
    }
    if (m == "unsubscribe") {
        sessions_.at(session).subscriptions.erase(p.at("subscriptionId"));
        return Json::object();
    }
    if (m == "transaction") {
        if (p.contains("expectedRevision") &&
            std::stoull(p.at("expectedRevision").get<std::string>()) != document_.revision)
            throw Error("conflict", "Document revision changed");
        Document candidate = document_;
        auto result = candidate.apply(p.at("operations"), session);
        candidate.validate();
        bool fast = true;
        size_t event_count = 0;
        for (const auto& op : p.at("operations")) {
            if (op.at("op") == "node.metadata.set" || op.at("op") == "node.metadata.delete")
                continue;
            if (op.at("op") != "parameter.set" && op.at("op") != "parameter.delete") {
                fast = false;
                break;
            }
            const auto& before = document_.nodes.at(op.at("nodeId"));
            const auto& after = candidate.nodes.at(op.at("nodeId"));
            std::string port = op.at("portId");
            auto ports = document_.inputs(before);
            auto it = std::find_if(ports.begin(), ports.end(), [&](const Port& x) { return x.id == port; });
            if (before.data.value("immutable", false) || it == ports.end() ||
                document_.values(before, *it).size() != candidate.values(after, *it).size()) {
                fast = false;
                break;
            }
            event_count += candidate.values(after, *it).size();
        }
        // A bulk parameter edit can use the same atomic plan swap as a structural
        // change. Reserve the event path for batches the real-time queue can ingest.
        if (fast && event_count <= 128) {
            if ((renderer_ && renderer_->event_capacity() < event_count) ||
                (!renderer_ && sessions_["@runtime"].outbox.size() + event_count > config_.outbox_limit))
                throw Error("capacity", "Parameter batch exceeds event capacity");
            candidate.revision = document_.revision + 1;
            document_ = std::move(candidate);
            plan_dirty_ |= event_count != 0;
            for (const auto& op : p.at("operations")) {
                if (op.at("op") != "parameter.set" && op.at("op") != "parameter.delete")
                    continue;
                const auto& n = document_.nodes.at(op.at("nodeId"));
                std::string port = op.at("portId");
                uint32_t channel = 0;
                const auto ports = document_.inputs(n);
                const auto it =
                    std::find_if(ports.begin(), ports.end(), [&](const Port& x) { return x.id == port; });
                for (float value : document_.values(n, *it)) {
                    Event e;
                    e.kind = EventKind::parameter;
                    e.frame = renderer_ ? renderer_->frame() : 0;
                    e.key = parameter_key(n, port, channel++);
                    e.value = value;
                    e.revision = document_.revision;
                    e.barrier = structure_revision_;
                    runtime_event(e);
                }
            }
            publish();
        } else
            commit(std::move(candidate));
        return {{"revision", std::to_string(document_.revision)}, {"operations", result}};
    }
    if (m == "parameter.schedule") {
        const auto& n = document_.nodes.at(p.at("nodeId"));
        const std::string port = p.at("portId");
        auto ports = document_.inputs(n);
        auto it = std::find_if(ports.begin(), ports.end(),
                               [&](const Port& x) { return x.id == port && x.kind == "signal"; });
        if (it == ports.end() || n.data.value("immutable", false))
            throw Error("invalid_parameter", "Unknown or immutable parameter");
        auto values = p.at("values").get<std::vector<float>>();
        if (values.size() != document_.values(n, *it).size())
            throw Error("invalid_channel", "Scheduled values must match parameter width");
        const uint64_t frame = std::stoull(p.at("frame").get<std::string>());
        if (renderer_ && (frame > renderer_->frame() + uint64_t(config_.sample_rate * 60) ||
                          renderer_->event_capacity() < values.size()))
            throw Error("capacity", "Scheduling horizon or queue capacity exceeded");
        if (!renderer_ && sessions_["@runtime"].outbox.size() + values.size() > config_.outbox_limit)
            throw Error("capacity", "Runtime bridge full");
        for (float value : values)
            if (!std::isfinite(value) || std::abs(value) > 1e9f)
                throw Error("invalid_parameter", "Parameter must be finite and bounded");
        for (uint32_t channel = 0; channel < values.size(); ++channel) {
            Event e;
            e.kind = EventKind::parameter;
            e.frame = frame;
            e.key = parameter_key(n, port, channel);
            e.value = values[channel];
            e.revision = document_.revision;
            e.barrier = structure_revision_;
            runtime_event(e);
        }
        return {{"scheduled", values.size()}, {"frame", std::to_string(frame)}};
    }
    if (m == "document.load") {
        Document candidate = Document::from_json(p.at("document"));
        for (auto& [id, n] : candidate.nodes)
            if (n.type == "midi.input" || n.type == "midi.output") {
                n.data.erase("owner");
                n.data["available"] = false;
            }
        // Rebind incarnations on load, preventing queued events from targeting a new patch.
        // Keep both the live incarnation watermark and the imported ID watermark.
        auto next = std::max(document_.next_id, candidate.next_id);
        for (auto& [id, n] : candidate.nodes)
            if (id != "root")
                n.incarnation = next++;
        candidate.next_id = next;
        commit(std::move(candidate));
        if (renderer_)
            renderer_->panic();
        return {{"revision", std::to_string(document_.revision)}};
    }
    if (m == "asset.put") {
        std::string id = p.at("id");
        auto samples = p.at("samples").get<std::vector<float>>();
        if (id.empty() || SampleInfo::valid_id(id) || id.size() > 128 || samples.empty() || samples.size() > 1024 * 1024)
            throw Error("invalid_asset", "Invalid asset ID or sample length");
        for (float s : samples)
            if (!std::isfinite(s))
                throw Error("invalid_asset", "Non-finite sample");
        if (assets_.contains(id) && *assets_.at(id).pcm != samples)
            throw Error("conflict", "Asset IDs are immutable");
        size_t total = samples.size();
        for (const auto& [name, values] : assets_)
            if (name != id && values.info.id.empty())
                total += values.info.frames;
        if (total > 8 * 1024 * 1024)
            throw Error("capacity", "Asset store full");
        assets_.try_emplace(id, std::move(samples));
        retry_assets();
        return {{"id", id}, {"samples", assets_.at(id).info.frames}};
    }
    if (m == "device.register") {
        const std::string key = p.at("deviceKey"), direction = p.at("direction");
        const std::string provider = p.value("provider", std::string("external"));
        const std::string device_name = p.value("deviceName", key);
        if ((provider != "external" && provider != "keyboard" && provider != "browser" &&
             provider != "native") ||
            device_name.size() > 512)
            throw Error("invalid_device", "Invalid MIDI device provider or name");
        if (key.empty() || key.size() > 128 || (direction != "input" && direction != "output"))
            throw Error("invalid_device", "Invalid device descriptor");
        Document candidate = document_;
        std::string id = p.value("nodeId", std::string());
        if (id.empty()) {
            for (const auto& [nid, n] : candidate.nodes)
                if (n.type == (direction == "input" ? "midi.input" : "midi.output") &&
                    n.data.value("owner", std::string()) == session &&
                    n.data.value("deviceKey", std::string()) == key)
                    id = nid;
        }
        if (id.empty()) {
            auto incarnation = candidate.next_id++;
            id = "device-" + std::to_string(incarnation);
            candidate.nodes.emplace(id, Node{id, direction == "input" ? "midi.input" : "midi.output",
                                             p.value("parent", std::string("root")), incarnation,
                                             Json::object(), Json::object(), p.value("name", key)});
        }
        auto& n = candidate.nodes.at(id);
        if (n.type != (direction == "input" ? "midi.input" : "midi.output"))
            throw Error("invalid_device", "Endpoint direction mismatch");
        auto owner = n.data.value("owner", std::string());
        if (!owner.empty() && owner != session && n.data.value("available", false) &&
            !p.value("takeOver", false))
            throw Error("ownership", "Device belongs to another session");
        const bool releasing = !owner.empty();
        const uint64_t source = stable_key(id + ":" + std::to_string(n.incarnation));
        // Reserve room for the release before committing ownership. A control-only
        // engine also emits a plan notification during commit.
        if (releasing && ((renderer_ && !renderer_->event_capacity()) ||
                          (!renderer_ && sessions_["@runtime"].outbox.size() + 2 > config_.outbox_limit)))
            throw Error("capacity", "Runtime event queue full");
        n.data = {{"owner", session}, {"deviceKey", key}, {"available", true}, {"format", "midi1-short"}};
        n.data["provider"] = provider;
        n.data["deviceName"] = device_name;
        n.name = p.value("name", n.name);
        commit(std::move(candidate));
        if (releasing) {
            Event e;
            e.kind = EventKind::source_offline;
            e.source = source;
            runtime_event(e);
            if (owner != session && sessions_.contains(owner))
                send(owner, {{"v", 1}, {"kind", "event"}, {"event", "device.released"}, {"nodeId", id}});
        }
        sessions_.at(session).last_midi_sequence.erase(id);
        return {{"nodeId", id},
                {"owner", session},
                {"source",
                 std::to_string(stable_key(id + ":" + std::to_string(document_.nodes.at(id).incarnation)))}};
    }
    if (m == "device.unregister") {
        std::string id = p.at("nodeId");
        auto& n = document_.nodes.at(id);
        if (n.type != "midi.input" && n.type != "midi.output")
            throw Error("invalid_device", "Expected a MIDI endpoint");
        const auto owner = n.data.value("owner", std::string());
        if (!owner.empty() && owner != session)
            throw Error("ownership", "Device belongs to another session");
        if (owner.empty() && !n.data.value("available", false))
            return Json::object();
        if ((renderer_ && !renderer_->event_capacity()) ||
            (!renderer_ && sessions_["@runtime"].outbox.size() + 2 > config_.outbox_limit))
            throw Error("capacity", "Runtime event queue full");
        Document candidate = document_;
        candidate.nodes.at(id).data["available"] = false;
        candidate.nodes.at(id).data.erase("owner");
        uint64_t source = stable_key(id + ":" + std::to_string(n.incarnation));
        commit(std::move(candidate));
        Event e;
        e.kind = EventKind::source_offline;
        e.source = source;
        runtime_event(e);
        return Json::object();
    }
    if (m == "midi.control") {
        const std::string id = p.at("nodeId");
        const auto& n = document_.nodes.at(id);
        if ((n.type != "sequencer" && n.type != "midi.input") || p.at("incarnation") != std::to_string(n.incarnation))
            throw Error("conflict", "Control MIDI destination is no longer available");
        auto& targets = sessions_.at(session).control_targets;
        const bool release = p.value("release", false);
        Json batch = release ? Json::array() : p.at("events");
        if (release) {
            if (!targets.contains(id) || targets.at(id) != n.incarnation) return {{"accepted", 0}};
            for (uint32_t channel = 0; channel < 16; ++channel) {
                batch.push_back({{"data", (0xb0 | channel) | (64 << 8)}});
                batch.push_back({{"data", (0xb0 | channel) | (123 << 8)}});
            }
        }
        if (!batch.is_array() || batch.empty() || batch.size() > 128)
            throw Error("capacity", "MIDI batch must contain 1..128 events");
        const size_t count = batch.size() + (release ? 1 : 0);
        if ((renderer_ && renderer_->event_capacity() < count) ||
            (!renderer_ && sessions_["@runtime"].outbox.size() + count > config_.outbox_limit))
            throw Error("capacity", "MIDI queue full");
        std::vector<Event> events;
        Event e;
        e.kind = EventKind::control_midi;
        e.source = stable_key(id + ":" + std::to_string(n.incarnation));
        e.origin = stable_key("control:" + session);
        e.frame = renderer_ ? renderer_->frame() : 0;
        e.barrier = structure_revision_;
        for (const auto& item : batch) {
            if (!item.at("data").is_number_unsigned() && !item.at("data").is_number_integer())
                throw Error("invalid_midi", "Expected a MIDI channel message");
            const auto data = item.at("data").get<int64_t>();
            const auto status = data & 255;
            if (data < 0 || data > 0x7f7fff || status < 0x80 || status >= 0xf0 ||
                (data & 0x808000)) throw Error("invalid_midi", "Expected a MIDI channel message");
            e.data = uint32_t(data);
            events.push_back(e);
        }
        for (const auto& event : events) runtime_event(event);
        if (release) {
            e.kind = EventKind::source_offline;
            runtime_event(e);
            targets.erase(id);
        } else targets[id] = n.incarnation;
        return {{"accepted", events.size()}};
    }
    if (m == "midi.note") {
        const std::string id = p.at("nodeId");
        const auto& n = document_.nodes.at(id);
        if (n.type != "midi.input")
            throw Error("invalid_device", "Expected a MIDI input");
        if (p.at("incarnation") != std::to_string(n.incarnation))
            throw Error("conflict", "MIDI input was replaced");
        if (!p.at("note").is_number_integer() || !p.at("velocity").is_number_integer() ||
            p.at("note") < 0 || p.at("note") > 127 || p.at("velocity") < 0 || p.at("velocity") > 127)
            throw Error("invalid_midi", "Note and velocity must be integers in 0..127");
        const int note = p.at("note"), velocity = p.at("velocity");
        auto& held = sessions_.at(session).virtual_notes;
        const bool down = held.contains(id) && held.at(id).first == n.incarnation && held.at(id).second.contains(note);
        if (down == (velocity != 0)) return {{"accepted", 0}};
        if ((renderer_ && !renderer_->event_capacity()) ||
            (!renderer_ && sessions_["@runtime"].outbox.size() >= config_.outbox_limit))
            throw Error("capacity", "MIDI queue full");
        Event e;
        e.source = stable_key(id + ":" + std::to_string(n.incarnation));
        e.origin = stable_key("virtual:" + session);
        e.data = (velocity ? 0x90 : 0x80) | (uint32_t(note) << 8) | (uint32_t(velocity) << 16);
        e.frame = renderer_ ? renderer_->frame() : 0;
        e.barrier = structure_revision_;
        runtime_event(e);
        if (velocity) {
            auto& entry = held[id];
            if (entry.first != n.incarnation) entry.second.clear();
            entry.first = n.incarnation;
            entry.second.insert(note);
        } else {
            held.at(id).second.erase(note);
            if (held.at(id).second.empty()) held.erase(id);
        }
        return {{"accepted", 1}};
    }
    if (m == "midi.send") {
        std::string id = p.at("nodeId");
        const auto& n = document_.nodes.at(id);
        const bool owned = config_.follower
            ? local_devices_.contains(id) && local_devices_.at(id).first == session &&
              local_devices_.at(id).second == n.data.value("owner", std::string())
            : n.data.value("owner", std::string()) == session;
        if (n.type != "midi.input" || !owned ||
            !n.data.value("available", false))
            throw Error("ownership", "Session does not own an available MIDI input");
        uint64_t sequence = std::stoull(p.at("sequence").get<std::string>());
        auto& seen = sessions_.at(session).last_midi_sequence;
        if (seen.contains(id) && sequence <= seen[id])
            return {{"duplicate", true}};
        const auto& batch = p.at("events");
        if (!batch.is_array() || batch.empty() || batch.size() > 128)
            throw Error("capacity", "MIDI batch must contain 1..128 events");
        if (renderer_ && renderer_->event_capacity() < batch.size())
            throw Error("capacity", "MIDI queue full");
        if (!renderer_ && sessions_["@runtime"].outbox.size() + batch.size() > config_.outbox_limit)
            throw Error("capacity", "Runtime bridge full");
        std::vector<Event> events;
        for (const auto& item : batch) {
            Event e;
            e.source = stable_key(id + ":" + std::to_string(n.incarnation));
            e.data = item.at("data");
            uint32_t status = e.data & 255;
            if (e.data > 0xffffff || status < 0x80 || status == 0xf0 || status == 0xf7 ||
                ((e.data >> 8) & 128) || ((e.data >> 16) & 128))
                throw Error("invalid_midi", "Expected MIDI 1 short message with 7-bit data bytes");
            e.frame = item.contains("frame") ? std::stoull(item.at("frame").get<std::string>())
                                             : (renderer_ ? renderer_->frame() : 0);
            if (renderer_ && e.frame > renderer_->frame() + uint64_t(config_.sample_rate * 60))
                throw Error("invalid_time", "MIDI scheduling horizon exceeds 60 seconds");
            e.barrier = structure_revision_;
            events.push_back(e);
        }
        for (auto e : events)
            runtime_event(e);
        seen[id] = sequence;
        return {{"accepted", events.size()}};
    }
    if (m == "transport") {
        std::string action = p.at("action");
        Event e;
        e.frame = renderer_ ? renderer_->frame() : 0;
        e.barrier = structure_revision_;
        if (action == "play")
            e.kind = EventKind::play;
        else if (action == "stop")
            e.kind = EventKind::stop;
        else if (action == "panic") {
            if (renderer_)
                renderer_->panic();
            else {
                e.kind = EventKind::panic;
                runtime_event(e);
            }
            for (auto& [id, state] : sessions_) state.virtual_notes.clear();
            return Json::object();
        } else if (action == "seek") {
            e.kind = EventKind::seek;
            e.value = p.at("beat");
            if (!std::isfinite(e.value) || e.value < 0 || e.value > 1e9f)
                throw Error("invalid_time", "Invalid beat position");
        } else
            throw Error("unknown_action", "Unknown transport action");
        runtime_event(e);
        if (action == "stop" || action == "seek")
            for (auto& [id, state] : sessions_) state.virtual_notes.clear();
        return Json::object();
    }
    throw Error("unknown_method", "Unknown method: " + m);
}
void Engine::submit(const std::string& session, const Json& request) {
    if (!sessions_.contains(session) && sessions_.size() >= 128)
        throw Error("capacity", "Session limit reached");
    auto& state = sessions_[session];
    Json response = {
        {"v", 1},
        {"kind", "response"},
        {"requestId", request.is_object() ? request.value("requestId", Json(nullptr)) : Json(nullptr)}};
    std::string id, dump;
    bool cache_response = true;
    try {
        const auto m = method(request);
        // Large live images and transient input must not evict mutation replay records.
        cache_response = m != "monitor.read" && m != "osc.output.status" && !m.starts_with("vst3.editor.");
        if (m == "session.close")
            throw Error("invalid_method", "Sessions are closed by their host");
        id = request.at("requestId");
        dump = request.dump();
        if (dump.size() > max_request_bytes)
            throw Error("capacity", "Message exceeds 1 MiB");
        if (state.requests.contains(id)) {
            if (state.requests.at(id).first != dump)
                throw Error("request_id_reused", "Request ID reused with different content");
            send(session, state.requests.at(id).second);
            return;
        }
        if (config_.follower && local_performance(m) && !synchronized_)
            throw Error("offline", "Follower is not synchronized with server");
        if (config_.follower && !local_method(m) && !local_performance(m)) {
            if (!synchronized_)
                throw Error("offline", "Slave is not synchronized with master");
            if (relays_.size() >= 128 || upstream_outbox_.size() >= 256)
                throw Error("capacity", "Relay queue full");
            for (const auto& [key, relay] : relays_)
                if (relay.first == session && relay.second.at("requestId") == id) {
                    if (relay.second != request)
                        throw Error("request_id_reused", "Pending request ID reused");
                    return;
                }
            auto relay_id = "relay-" + std::to_string(++relay_counter_);
            Json forwarded = {{"v", 1},
                              {"kind", "request"},
                              {"requestId", relay_id},
                              {"method", "relay"},
                              {"params", {{"client", session}, {"request", request}}}};
            relays_[relay_id] = {session, request};
            upstream_outbox_.push_back(std::move(forwarded));
            return;
        }
        response["result"] = execute(session, request);
        response["ok"] = true;
    } catch (const Error& error) {
        response["ok"] = false;
        response["error"] = {{"code", error.code}, {"message", error.what()}};
    } catch (const std::exception& error) {
        response["ok"] = false;
        response["error"] = {{"code", "invalid_request"}, {"message", error.what()}};
    }
    if (cache_response && !id.empty() && !state.requests.contains(id)) {
        state.requests[id] = {dump, response};
        state.request_order.push_back(id);
        if (state.request_order.size() > 256) {
            state.requests.erase(state.request_order.front());
            state.request_order.pop_front();
        }
    }
    send(session, std::move(response));
}
void Engine::submit_text(const std::string& session, std::string_view text) noexcept {
    try {
        if (text.size() > max_request_bytes)
            throw Error("capacity", "Message exceeds 1 MiB");
        submit(session, Json::parse(text, [](int depth, Json::parse_event_t, Json&) {
                   if (depth > 64)
                       throw Error("capacity", "JSON nesting exceeds 64");
                   return true;
               }));
    } catch (const std::exception& e) {
        try {
            send(session, {{"v", 1},
                           {"kind", "response"},
                           {"requestId", nullptr},
                           {"ok", false},
                           {"error", {{"code", "invalid_json"}, {"message", e.what()}}}});
        } catch (...) {
        }
    }
}
bool Engine::poll(const std::string& id, Json& message) {
    auto it = sessions_.find(id);
    if (it == sessions_.end() || it->second.outbox.empty())
        return false;
    message = std::move(it->second.outbox.front());
    it->second.outbox.pop_front();
    return true;
}
void Engine::midi_output(uint64_t source, uint64_t frame, uint32_t data) {
    for (const auto& [id, n] : document_.nodes)
        if (n.type == "midi.output" && n.data.value("available", false) &&
            stable_key(id + ":" + std::to_string(n.incarnation)) == source) {
            auto owner = n.data.value("owner", std::string());
            if (config_.follower) {
                const auto local = local_devices_.find(id);
                if (local == local_devices_.end() || local->second.second != owner) return;
                owner = local->second.first;
            }
            if (!owner.empty())
                send(owner, {{"v", 1},
                             {"kind", "event"},
                             {"event", "midi.output"},
                             {"nodeId", id},
                             {"frame", std::to_string(frame)},
                             {"data", data}});
        }
}
void Engine::midi_output_panic() {
    std::set<std::string> owners;
    for (const auto& [id, node] : document_.nodes)
        if (node.type == "midi.output" && node.data.value("available", false)) {
            if (config_.follower) {
                if (local_devices_.contains(id)) owners.insert(local_devices_.at(id).first);
            } else owners.insert(node.data.value("owner", std::string()));
        }
    for (const auto& owner : owners)
        if (!owner.empty())
            send(owner, {{"v", 1}, {"kind", "event"}, {"event", "midi.panic"}});
}
void Engine::service() {
    if (native_plugins_) {
        const auto operations = native_plugins_->service(document_);
        if (!operations.empty()) try {
            execute("@vst3-editor", {{"method", "transaction"}, {"v", 1}, {"kind", "request"},
                {"requestId", "editor-edit"}, {"params", {{"operations", operations}}}});
        } catch (const std::exception& error) { native_plugins_->edit_error(error.what()); }
    }
    if (!renderer_)
        return;
    renderer_->collect();
    if (osc_output_) osc_output_->service(document_, *renderer_);
    PerformanceEvent performance_event;
    for (uint32_t count = 0; count < max_events && renderer_->poll_performance(performance_event); ++count)
        performance_output(performance_event);
    if (renderer_->poll_performance_overflow())
        performance_output({PerformanceKind::overflow});
    Event e;
    for (uint32_t count = 0; count < max_events && renderer_->poll_midi(e); ++count)
        midi_output(e.source, e.frame, e.data);
    if (renderer_->poll_output_panic())
        midi_output_panic();
    auto rev = renderer_->active_revision();
    if (rev != last_active_revision_) {
        last_active_revision_ = rev;
        send("@runtime",
             {{"v", 1}, {"kind", "event"}, {"event", "runtime.active"}, {"revision", std::to_string(rev)}});
    }
}
#include "sequence_engine.inc"
void Engine::disconnect(const std::string& session) {
    if (native_plugins_) native_plugins_->disconnect(session);
    if (const auto found = sessions_.find(session); found != sessions_.end()) {
        const auto controls = found->second.control_targets;
        for (const auto& [id, incarnation] : controls) {
            try {
                execute(session, {{"v", 1}, {"kind", "request"}, {"requestId", "release-control"}, {"method", "midi.control"}, {"params", {{"nodeId", id}, {"incarnation", std::to_string(incarnation)}, {"release", true}}}});
            } catch (...) {
                Event release;
                release.kind = EventKind::source_offline;
                release.source = stable_key(id + ":" + std::to_string(incarnation));
                release.origin = stable_key("control:" + session);
                try { runtime_event(release); } catch (...) { if (renderer_) renderer_->panic(); }
            }
        }
        for (const auto& [id, held] : found->second.virtual_notes) {
            Event e;
            e.source = stable_key(id + ":" + std::to_string(held.first));
            e.origin = stable_key("virtual:" + session);
            e.frame = renderer_ ? renderer_->frame() : 0;
            e.barrier = structure_revision_;
            try {
                // Release external MIDI notes before retiring this virtual performer.
                for (const int note : held.second) {
                    e.data = 0x80 | (uint32_t(note) << 8);
                    runtime_event(e);
                }
                e.kind = EventKind::source_offline;
                runtime_event(e);
            } catch (...) {
                if (renderer_) renderer_->panic();
                else { e.kind = EventKind::panic; runtime_event(e); }
            }
        }
    }
    if (config_.follower) {
        if (synchronized_)
            upstream_outbox_.push_back(
                {{"v", 1},
                 {"kind", "request"},
                 {"requestId", "close-" + std::to_string(++relay_counter_)},
                 {"method", "relay"},
                 {"params",
                  {{"client", session},
                   {"request",
                    {{"v", 1}, {"kind", "request"}, {"requestId", "close"}, {"method", "session.close"}}}}}});
        sessions_.erase(session);
        return;
    }
    std::vector<std::string> children;
    for (const auto& [scoped, owner] : relay_owners_)
        if (owner.first == session)
            children.push_back(scoped);
    for (const auto& child : children)
        disconnect(child);
    Document candidate = document_;
    bool changed = false;
    std::vector<uint64_t> sources;
    for (auto& [id, n] : candidate.nodes)
        if (n.data.value("owner", std::string()) == session) {
            n.data["available"] = false;
            n.data.erase("owner");
            changed = true;
            sources.push_back(stable_key(id + ":" + std::to_string(n.incarnation)));
        }
    if (changed) {
        commit(std::move(candidate));
        for (auto source : sources) {
            Event e;
            e.kind = EventKind::source_offline;
            e.source = source;
            try {
                runtime_event(e);
            } catch (...) {
                if (renderer_)
                    renderer_->panic();
            }
        }
    }
    sessions_.erase(session);
    relay_owners_.erase(session);
}
void Engine::connect_upstream() {
    if (!config_.follower)
        throw Error("role", "Only a slave can connect upstream");
    auto previous = upstream_subscription_;
    auto devices = std::move(local_devices_); // Keep bindings across a subscription resnapshot.
    disconnect_upstream();
    local_devices_ = std::move(devices);
    if (!previous.empty())
        upstream_outbox_.push_back({{"v", 1},
                                    {"kind", "request"},
                                    {"requestId", "unwatch-" + std::to_string(++relay_counter_)},
                                    {"method", "unsubscribe"},
                                    {"params", {{"subscriptionId", previous}}}});
    upstream_outbox_.push_back(
        {{"v", 1},
         {"kind", "request"},
         {"requestId", "mirror-" + std::to_string(++relay_counter_)},
         {"method", "subscribe"},
         {"params", {{"target", {{"kind", "document"}, {"id", "root"}}}, {"recursive", true}}}});
}
void Engine::disconnect_upstream() {
    synchronized_ = false;
    upstream_epoch_.clear();
    upstream_sequence_ = 0;
    upstream_outbox_.clear();
    for (const auto& [id, relay] : relays_)
        send(relay.first,
             {{"v", 1},
              {"kind", "response"},
              {"requestId", relay.second.at("requestId")},
              {"ok", false},
              {"error",
               {{"code", "offline"}, {"message", "Upstream disconnected; reconcile before retrying"}}}});
    relays_.clear();
    local_devices_.clear();
    for (auto& [id, state] : sessions_) state.virtual_notes.clear();
    if (renderer_)
        renderer_->panic();
    else {
        Event event;
        event.kind = EventKind::panic;
        runtime_event(event);
    }
}
bool Engine::poll_upstream(Json& message) {
    if (upstream_outbox_.empty())
        return false;
    message = std::move(upstream_outbox_.front());
    upstream_outbox_.pop_front();
    return true;
}
void Engine::receive_upstream(const Json& message) {
    if (!config_.follower)
        throw Error("role", "Only a slave can receive upstream events");
    if (message.value("event", std::string()) == "relay.event") {
        send(message.at("client"), message.at("message"));
        return;
    }
    if (message.value("kind", std::string()) == "response") {
        auto id = message.value("requestId", std::string());
        auto it = relays_.find(id);
        if (it == relays_.end())
            return;
        auto [session, original] = it->second;
        if (message.value("ok", false) && original.at("method") == "device.register") {
            const auto& result = message.at("result");
            const std::string node = result.at("nodeId");
            if (local_devices_.contains(node)) {
                Event event;
                event.kind = EventKind::source_offline;
                event.source = std::stoull(result.at("source").get<std::string>());
                runtime_event(event);
            }
            local_devices_[node] = {session, result.at("owner")};
            sessions_[session].last_midi_sequence.erase(node);
        }
        Json response = message;
        response["requestId"] = original.at("requestId");
        auto& state = sessions_[session];
        auto request_id = original.at("requestId").get<std::string>();
        state.requests[request_id] = {original.dump(), response};
        state.request_order.push_back(request_id);
        if (state.request_order.size() > 256) {
            state.requests.erase(state.request_order.front());
            state.request_order.pop_front();
        }
        send(session, response);
        relays_.erase(it);
        return;
    }
    auto type = message.value("event", std::string());
    if (type == "resync_required") {
        connect_upstream();
        return;
    }
    try {
        Document candidate;
        if (type == "state.snapshot") {
            candidate = Document::from_json(message.at("document"));
            upstream_epoch_ = message.at("epoch");
            upstream_subscription_ = message.at("subscriptionId");
            upstream_sequence_ = std::stoull(message.at("sequence").get<std::string>());
        } else if (type == "state.changed") {
            if (message.at("subscriptionId") != upstream_subscription_)
                return;
            if (!synchronized_ || message.at("epoch") != upstream_epoch_) {
                connect_upstream();
                return;
            }
            auto seq = std::stoull(message.at("sequence").get<std::string>());
            if (seq <= upstream_sequence_)
                return;
            if (seq != upstream_sequence_ + 1) {
                connect_upstream();
                return;
            }
            candidate = Document::from_json(document_.json().patch(message.at("patch")));
            upstream_sequence_ = seq;
        } else
            return;
        candidate.validate(true);
        const bool metadata_only = type == "state.changed" && only_metadata_changed(document_, candidate);
        const auto take_state = take_.value("state", std::string());
        if (!metadata_only &&
            (take_state == "pending" || take_state == "recording" || take_state == "finishing")) {
            // A peer can change the shared graph during a local take. Stop the
            // capture and retain its raw data instead of inserting a false replay.
            take_["incomplete"] = true;
            sequence_request("sequencer.record", {{"action", "stop"}});
        }
        std::vector<Event> parameters;
        const bool fast = type == "state.changed" && !plan_bytes_.empty() &&
            parameter_changes(document_, candidate, parameters) && parameters.size() <= 128 &&
            (renderer_ ? renderer_->event_capacity() >= parameters.size()
                       : sessions_["@runtime"].outbox.size() + parameters.size() < config_.outbox_limit);
        const bool sequences = !fast && !metadata_only && type == "state.changed" &&
                               !plan_bytes_.empty() && update_sequences(candidate);
        for (auto it = local_devices_.begin(); it != local_devices_.end();) {
            const auto before = document_.nodes.find(it->first), after = candidate.nodes.find(it->first);
            if (after == candidate.nodes.end() || !after->second.data.value("available", false) ||
                after->second.data.value("owner", std::string()) != it->second.second ||
                (before != document_.nodes.end() && before->second.incarnation != after->second.incarnation)) {
                if (before != document_.nodes.end()) {
                    Event event;
                    event.kind = EventKind::source_offline;
                    event.source = stable_key(before->first + ":" + std::to_string(before->second.incarnation));
                    runtime_event(event);
                }
                it = local_devices_.erase(it);
            } else ++it;
        }
        document_ = std::move(candidate);
        synchronized_ = true;
        publish();
        if (fast) {
            plan_dirty_ |= !parameters.empty();
            for (auto event : parameters) {
                event.frame = renderer_ ? renderer_->frame() : 0;
                event.barrier = structure_revision_;
                runtime_event(event);
            }
        } else if (!metadata_only && !sequences)
            try {
                prepare();
            } catch (const std::exception& e) {
                send("@runtime", {{"v", 1},
                                  {"kind", "event"},
                                  {"event", "runtime.error"},
                                  {"message", e.what()},
                                  {"revision", std::to_string(document_.revision)}});
            }
    } catch (const std::exception&) {
        connect_upstream();
    }
}
} // namespace sqrctl
