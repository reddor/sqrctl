#include "sqrctl/preset.hpp"
#include <cmath>

namespace sqrctl {
namespace {
void require(bool valid, const std::string& message) {
    if (!valid)
        throw Error("invalid_preset", message);
}
void text_field(const Json& j, const char* key, size_t limit, bool empty = false) {
    require(j.contains(key) && j.at(key).is_string(), std::string("Expected preset ") + key);
    const auto s = j.at(key).get<std::string>();
    require((empty || !s.empty()) && s.size() <= limit, std::string("Invalid preset ") + key);
}
bool group(const Node& n) {
    return n.type == "group" || n.type == "instrument";
}
bool hardware(const std::string& t) {
    return t == "master" || t == "mixer.sum" || t == "audio.input" || t == "audio.output" || t == "midi.input" || t == "midi.output" || t == "osc.output";
}
bool outside_instrument(const std::string& t) {
    return t == "instrument" || t == "mixer.channel" || t == "mixer.sendto" ||
           t == "midi.note" || t == "midi.arpeggiator";
}
struct Definition {
    Document graph;
    std::string root;
    Json requirements;
    bool voice{}, instruments{};
};
Definition definition(const Json& preset) {
    require(preset.is_object() && preset.value("format", std::string()) == "sqrctl.preset" &&
                preset.value("version", 0) == 1,
            "Unsupported preset format/version");
    require(preset.dump().size() <= 900000, "Preset exceeds the 900 KB package limit");
    text_field(preset, "id", 128);
    text_field(preset, "revision", 128);
    text_field(preset, "title", 160);
    text_field(preset, "description", 4000, true);
    require(preset.at("tags").is_array() && preset.at("tags").size() <= 24, "Expected up to 24 tags");
    for (const auto& tag : preset.at("tags"))
        require(tag.is_string() && tag.get<std::string>().size() <= 64, "Invalid preset tag");
    require(preset.at("assets").is_array() && preset.at("assets").empty(),
            "Sample-backed presets require asset transfer support");
    const auto& graph = preset.at("graph");
    const auto& nodes = graph.at("nodes");
    const auto& edges = graph.at("connections");
    require(nodes.is_array() && !nodes.empty() && edges.is_array() &&
                nodes.size() + edges.size() <= max_preset_operations,
            "Preset must contain at most 480 nodes and connections combined");
    Definition result;
    result.root = graph.at("root");
    require(result.root != "root", "Package root must use a local ID, not root");
    for (const auto& value : nodes) {
        Node n{value.at("id"),         value.at("type"), value.at("parent"), result.graph.next_id++,
               value.at("parameters"), value.at("data"), value.at("name"),   value.at("metadata")};
        require(n.id != "root" && !result.graph.nodes.contains(n.id), "Duplicate or reserved preset node ID");
        require(!hardware(n.type),
                "Move hardware endpoints outside the preset and connect them through group ports");
        require(n.type != "sample" && n.type != "sequencer.wave", "Sample-backed presets require asset transfer support");
        require(!value.contains("incarnation"), "Presets cannot contain runtime incarnations");
        require(!n.data.contains("owner") && !n.data.contains("deviceKey") && !n.data.contains("available"),
                "Presets cannot contain device bindings");
        result.graph.nodes.emplace(n.id, std::move(n));
    }
    require(result.graph.nodes.contains(result.root) && group(result.graph.nodes.at(result.root)),
            "Preset root must be a group or instrument");
    require(result.graph.nodes.at(result.root).parent.empty(), "Preset root must have no external parent");
    for (const auto& [id, n] : result.graph.nodes) {
        if (id == "root" || id == "master" || id == "mixer-sum")
            continue;
        auto parent = n.parent;
        std::set<std::string> seen{id};
        bool in_voice = false;
        while (id != result.root && parent != result.root) {
            require(result.graph.nodes.contains(parent) && parent != "root" && seen.insert(parent).second,
                    "Preset contains an external parent or containment cycle");
            in_voice |= result.graph.nodes.at(parent).type == "instrument";
            parent = result.graph.nodes.at(parent).parent;
        }
        in_voice |= id != result.root && result.graph.nodes.at(result.root).type == "instrument";
        result.voice |= n.type == "note" && !in_voice;
        result.instruments |= outside_instrument(n.type);
    }
    require(!(result.voice && result.instruments),
            "Preset mixes an external voice context with nested instruments");
    for (const auto& value : edges) {
        Edge e{value.at("id"), value.at("from"), value.at("output"), value.at("to"), value.at("input")};
        require(e.from != "root" && e.to != "root" && !result.graph.edges.contains(e.id),
                "Invalid or duplicate preset connection");
        result.graph.edges.emplace(e.id, std::move(e));
    }
    Json types = Json::object();
    for (const auto& [id, n] : result.graph.nodes)
        if (id != "root" && id != "master" && id != "mixer-sum")
            types[n.type] = node_type_version(n.type);
    result.requirements = {{"nodeTypes", types},
                           {"context", result.voice         ? "instrument"
                                       : result.instruments ? "outside-instrument"
                                                            : "any"}};
    require(preset.at("requirements") == result.requirements,
            "Preset requirements do not match its graph or supported node versions");
    result.graph.nodes.at(result.root).parent = "root";
    if (result.voice) {
        std::string wrapper = "preset-context";
        while (result.graph.nodes.contains(wrapper))
            wrapper += "x";
        result.graph.nodes.emplace(wrapper, Node{wrapper, "instrument", "root", result.graph.next_id++,
                                                 Json::object(), Json::object(), "Validation context"});
        result.graph.nodes.at(result.root).parent = wrapper;
    }
    result.graph.validate();
    return result;
}
void check_position(const Json& pos) {
    require(pos.is_array() && pos.size() == 2, "Expected a two-dimensional preset position");
    for (const auto& x : pos)
        require(x.is_number() && std::isfinite(x.get<double>()) && std::abs(x.get<double>()) <= 1e9,
                "Invalid preset position");
}
} // namespace

Json validate_preset(const Json& preset, float sample_rate) {
    auto def = definition(preset);
    // Probe every public signal output, even before the instance has external wires.
    auto parent = def.graph.nodes.at(def.root).parent;
    std::string output = "preset-probe";
    while (def.graph.nodes.contains(output))
        output += "x";
    def.graph.nodes.emplace(output, Node{output, parent == "root" ? "audio.output" : "group.output", parent,
                                         def.graph.next_id++, Json::object(),
                                         parent == "root" ? Json::object() : Json{{"port", "probe"}},
                                         "Validation output"});
    auto probe_id = [&]() {
        std::string id;
        do {
            id = "probe-" + std::to_string(def.graph.next_id++);
        } while (def.graph.edges.contains(id));
        return id;
    };
    for (const auto& port : def.graph.outputs(def.graph.nodes.at(def.root))) {
        if (port.kind != "signal")
            continue;
        const auto id = probe_id();
        def.graph.edges.emplace(id, Edge{id, def.root, port.id, output, "in"});
    }
    if (parent != "root") {
        std::string sink = output + "-sink";
        while (def.graph.nodes.contains(sink))
            sink += "x";
        def.graph.nodes.emplace(sink, Node{sink, "audio.output", "root", def.graph.next_id++, Json::object(),
                                           Json::object(), "Validation sink"});
        const auto id = probe_id();
        def.graph.edges.emplace(id, Edge{id, parent, "probe", sink, "in"});
    }
    (void)compile(def.graph, sample_rate);
    Json inputs = Json::array(), outputs = Json::array();
    for (const auto& port : def.graph.inputs(def.graph.nodes.at(def.root)))
        inputs.push_back({{"id", port.id}, {"kind", port.kind}, {"default", port.defaults}});
    for (const auto& port : def.graph.outputs(def.graph.nodes.at(def.root)))
        outputs.push_back({{"id", port.id}, {"kind", port.kind}});
    return {{"requirements", def.requirements}, {"inputs", inputs}, {"outputs", outputs}};
}

Json capture_preset(const Document& document, const Json& options) {
    const std::string root = options.at("nodeId");
    require(root != "root" && document.nodes.contains(root) && group(document.nodes.at(root)),
            "Select a group or instrument to save as a preset");
    std::map<std::string, std::string> ids{{root, "p0"}};
    for (const auto& [id, n] : document.nodes)
        if (id != root && document.descendant(id, root))
            ids[id] = "p" + std::to_string(ids.size());
    Json nodes = Json::array(), connections = Json::array(), types = Json::object(), warnings = Json::array();
    bool voice = false, instruments = false;
    for (const auto& [id, local] : ids) {
        const auto& n = document.nodes.at(id);
        auto data = n.data, metadata = n.metadata, parameters = n.parameters;
        if (n.type == "mixer.channel") {
            const auto target = data.value("target", std::string("mixer-sum"));
            if (ids.contains(target)) data["target"] = ids.at(target);
            else if (!target.empty() && target != "mixer-sum") {
                data["target"] = "";
                warnings.push_back("Mixer destination outside this preset was left unassigned: " + target);
            }
        }
        if (n.type == "mixer.channel" && data.contains("sends")) {
            auto sends = Json::object();
            for (const auto& [target, tap] : data.at("sends").items()) parameters.erase("send:" + target);
            for (const auto& [target, tap] : data.at("sends").items()) {
                const auto port = "send:" + target;
                if (ids.contains(target)) {
                    sends[ids.at(target)] = tap;
                    if (n.parameters.contains(port)) parameters["send:" + ids.at(target)] = n.parameters.at(port);
                } else warnings.push_back("Aux bus outside this preset was left unassigned: " + target);
            }
            data["sends"] = sends;
        }
        if (id == root) {
            metadata.erase("org.sqrctl.preset");
            metadata["org.example.editor"]["position"] = {0, 0};
        }
        auto parent = n.parent;
        bool in_voice = false;
        while (ids.contains(parent)) {
            in_voice |= document.nodes.at(parent).type == "instrument";
            parent = document.nodes.at(parent).parent;
        }
        voice |= n.type == "note" && !in_voice;
        instruments |= outside_instrument(n.type);
        types[n.type] = node_type_version(n.type);
        nodes.push_back({{"id", local},
                         {"type", n.type},
                         {"parent", id == root ? "" : ids.at(n.parent)},
                         {"parameters", parameters},
                         {"data", data},
                         {"name", n.name},
                         {"metadata", metadata}});
    }
    for (const auto& [id, e] : document.edges)
        if (ids.contains(e.from) && ids.contains(e.to) &&
            !(document.nodes.at(e.to).type == "mixer.channel" && e.input.starts_with("send:") && !ids.contains(e.input.substr(5))))
            connections.push_back({{"id", "e" + std::to_string(connections.size())},
                                   {"from", ids.at(e.from)},
                                   {"output", e.output},
                                   {"to", ids.at(e.to)},
                                   {"input", document.nodes.at(e.to).type == "mixer.channel" && e.input.starts_with("send:") ? "send:" + ids.at(e.input.substr(5)) : e.input}});
    Json preset = {{"format", "sqrctl.preset"},
                   {"version", 1},
                   {"id", options.at("presetId")},
                   {"title", options.value("title", document.nodes.at(root).name)},
                   {"description", options.value("description", "")},
                   {"tags", options.value("tags", Json::array())},
                   {"assets", Json::array()},
                   {"requirements",
                    {{"nodeTypes", types},
                     {"context", voice         ? "instrument"
                                 : instruments ? "outside-instrument"
                                               : "any"}}},
                   {"graph", {{"root", "p0"}, {"nodes", nodes}, {"connections", connections}}}};
    preset["revision"] = std::to_string(stable_key(preset.dump()));
    auto summary = validate_preset(preset);
    return {{"preset", preset}, {"summary", summary}, {"warnings", warnings}};
}

PresetInsertion insert_preset(const Document& document, const Json& preset, const Json& options) {
    auto def = definition(preset);
    const std::string parent = options.value("parent", std::string("root"));
    require(document.nodes.contains(parent) && group(document.nodes.at(parent)),
            "Preset destination is not a group");
    bool in_voice = false;
    for (auto p = parent; !p.empty(); p = document.nodes.at(p).parent)
        in_voice |= document.nodes.at(p).type == "instrument";
    require(!def.voice || in_voice, "This preset requires an instrument");
    require(!def.instruments || !in_voice, "Instruments, mixer nodes and MIDI generators must stay outside instruments");
    PresetInsertion result{document, Json::object()};
    Json ids = Json::object();
    auto allocate = [&]() {
        std::string id;
        do {
            id = "preset-" + std::to_string(result.document.next_id++);
        } while (result.document.nodes.contains(id) || result.document.edges.contains(id));
        return id;
    };
    for (const auto& n : preset.at("graph").at("nodes"))
        ids[n.at("id").get<std::string>()] = allocate();
    for (const auto& value : preset.at("graph").at("nodes")) {
        const std::string local = value.at("id"), id = ids.at(local);
        auto data = value.at("data"), metadata = value.at("metadata"), parameters = value.at("parameters");
        if (value.at("type") == "mixer.channel") {
            const auto target = data.value("target", std::string());
            if (ids.contains(target)) data["target"] = ids.at(target);
        }
        if (value.at("type") == "mixer.channel" && data.contains("sends")) {
            auto sends = Json::object();
            for (const auto& [target, tap] : data.at("sends").items()) parameters.erase("send:" + target);
            for (const auto& [target, tap] : data.at("sends").items()) {
                const auto mapped = ids.at(target).get<std::string>();
                sends[mapped] = tap;
                if (value.at("parameters").contains("send:" + target))
                    parameters["send:" + mapped] = value.at("parameters").at("send:" + target);
            }
            data["sends"] = sends;
        }
        if (local == def.root) {
            const auto pos = options.value("position", Json::array({0, 0}));
            check_position(pos);
            metadata["org.example.editor"]["position"] = pos;
            metadata["org.sqrctl.preset"] = {{"id", preset.at("id")}, {"revision", preset.at("revision")}};
        }
        result.document.nodes.emplace(
            id, Node{id, value.at("type"),
                     local == def.root ? parent
                                       : ids.at(value.at("parent").get<std::string>()).get<std::string>(),
                     result.document.next_id++, parameters, data,
                     local == def.root ? preset.at("title").get<std::string>()
                                       : value.at("name").get<std::string>(),
                     metadata});
    }
    for (const auto& e : preset.at("graph").at("connections")) {
        const auto id = allocate();
        result.document.edges.emplace(id, Edge{id, ids.at(e.at("from").get<std::string>()), e.at("output"),
                                               ids.at(e.at("to").get<std::string>()),
                                               def.graph.nodes.at(e.at("to")).type == "mixer.channel" && e.at("input").get<std::string>().starts_with("send:")
                                                   ? "send:" + ids.at(e.at("input").get<std::string>().substr(5)).get<std::string>() : e.at("input").get<std::string>()});
    }
    result.document.validate();
    result.result = {{"rootId", ids.at(def.root)}, {"idMap", ids}};
    return result;
}
} // namespace sqrctl
