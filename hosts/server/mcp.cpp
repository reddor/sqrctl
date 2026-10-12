#include "mcp.h"
#include <algorithm>

namespace sqrctl::mcp {
namespace {
Json object(Json properties = Json::object(), Json required = Json::array()) {
    return {{"type", "object"},
            {"properties", properties},
            {"required", required},
            {"additionalProperties", false}};
}
const Json string = {{"type", "string"}};
const Json number = {{"type", "number"}};
const Json data = {{"type", "object"}};
Json array(const Json& items) {
    return {{"type", "array"}, {"items", items}};
}

Json operationSchema() {
    Json variants = Json::array();
    auto add = [&](const char* name, Json properties, Json required) {
        properties["op"] = {{"type", "string"}, {"enum", {name}}};
        required.push_back("op");
        variants.push_back(object(std::move(properties), std::move(required)));
    };
    add("node.create",
        {{"id", string},
         {"type", string},
         {"parent", string},
         {"name", string},
         {"parameters", data},
         {"data", data},
         {"metadata", data}},
        {"type"});
    add("node.delete", {{"id", string}}, {"id"});
    add("node.move", {{"id", string}, {"parent", string}}, {"id", "parent"});
    add("node.rename", {{"id", string}, {"name", string}}, {"id", "name"});
    add("node.data", {{"id", string}, {"data", data}}, {"id", "data"});
    add("node.metadata.set", {{"id", string}, {"key", string}, {"value", Json::object()}},
        {"id", "key", "value"});
    add("node.metadata.delete", {{"id", string}, {"key", string}}, {"id", "key"});
    auto values = array(number);
    values["minItems"] = 1;
    values["maxItems"] = 32;
    add("parameter.set", {{"nodeId", string}, {"portId", string}, {"values", values}},
        {"nodeId", "portId", "values"});
    add("parameter.delete", {{"nodeId", string}, {"portId", string}}, {"nodeId", "portId"});
    add("connect", {{"id", string}, {"from", string}, {"output", string}, {"to", string}, {"input", string}},
        {"from", "output", "to", "input"});
    add("disconnect", {{"id", string}}, {"id"});
    add("document.data", {{"data", data}}, {"data"});
    return {{"oneOf", variants}};
}

struct Tool {
    const char* method;
    Json definition;
};
const std::vector<Tool>& tools() {
    static const std::vector<Tool> list = [] {
        std::vector<Tool> result;
        auto add = [&](const char* name, const char* method, const char* description, const Json& schema,
                       bool readOnly, bool destructive = false) {
            result.push_back({method,
                              {{"name", name},
                               {"description", description},
                               {"inputSchema", schema},
                               {"annotations",
                                {{"readOnlyHint", readOnly},
                                 {"destructiveHint", destructive},
                                 {"openWorldHint", false}}}}});
        };
        add("sqrctl_hello", "hello",
            "Inspect engine capabilities, audio availability, limits and document revision.", object(), true);
        add("sqrctl_types", "types",
            "List node types with their input/output port IDs, kinds and defaults. Consult before creating "
            "nodes or connections.",
            object(), true);
        add("sqrctl_snapshot", "snapshot",
            "Read the complete shared patch, including nodes, connections and revision. Read before editing; "
            "pass its revision as expectedRevision.",
            object(), true);
        add("sqrctl_status", "status",
            "Read playback status and active/desired revisions. Playback fields are null without native "
            "audio.",
            object(), true);
        add("sqrctl_plan", "plan", "Read compilation diagnostics for the current patch.", object(), true);
        auto operations = array(operationSchema());
        operations["minItems"] = 1;
        operations["maxItems"] = 512;
        auto revision = string;
        revision["pattern"] = "^[0-9]+$";
        revision["description"] =
            "Decimal revision string from sqrctl_snapshot; prevents overwriting concurrent edits.";
        add("sqrctl_transaction", "transaction",
            "Atomically edit the shared patch; all operations validate and compile before commit. Use "
            "expectedRevision. "
            "Node IDs may be chosen in node.create and reused by later operations. Parent defaults to root. "
            "Set tempo with parameter.set on master, portId bpm, values [BPM]. Changes reach connected "
            "editors.",
            object({{"operations", operations}, {"expectedRevision", revision}}, {"operations"}), false,
            true);
        add("sqrctl_document_load", "document.load",
            "Replace the entire shared patch with a snapshot document. This discards the current patch and "
            "resets hardware bindings. "
            "Use expectedRevision to guard against concurrent edits; save a snapshot first.",
            object({{"document", data}, {"expectedRevision", revision}}, {"document"}), false, true);
        add("sqrctl_transport", "transport",
            "Control native server playback: play, stop, panic (release notes), or seek to a zero-based "
            "beat. "
            "Requires server audio (--live or --capture); does not control browser-local playback.",
            object({{"action", {{"type", "string"}, {"enum", {"play", "stop", "panic", "seek"}}}},
                    {"beat", {{"type", "number"}, {"minimum", 0}}}},
                   {"action"}),
            false);
        add("sqrctl_preset_capture", "preset.capture",
            "Capture a group/instrument as a portable preset package returned as JSON; no files are written.",
            object({{"nodeId", string},
                    {"presetId", string},
                    {"title", string},
                    {"description", string},
                    {"tags", array(string)}},
                   {"nodeId", "presetId"}),
            true);
        add("sqrctl_preset_validate", "preset.validate",
            "Validate a supplied preset package and inspect requirements and public ports without editing "
            "the patch.",
            object({{"preset", data}}, {"preset"}), true);
        auto position = array(number);
        position["minItems"] = position["maxItems"] = 2;
        add("sqrctl_preset_instantiate", "preset.instantiate",
            "Insert a supplied preset package into the shared patch with fresh IDs in one atomic commit; "
            "returns rootId, idMap and revision.",
            object({{"preset", data},
                    {"parent", string},
                    {"position", position},
                    {"expectedRevision", revision}},
                   {"preset"}),
            false);
        return result;
    }();
    return list;
}

// Validate the schema vocabulary used by this fixed catalog. The engine still
// performs all domain validation and atomic compilation before accepting edits.
bool valid(const Json& value, const Json& schema) {
    if (schema.contains("oneOf"))
        return std::count_if(schema["oneOf"].begin(), schema["oneOf"].end(),
                             [&](const Json& item) { return valid(value, item); }) == 1;
    auto type = schema.value("type", std::string());
    if ((type == "object" && !value.is_object()) || (type == "array" && !value.is_array()) ||
        (type == "string" && !value.is_string()) || (type == "number" && !value.is_number()))
        return false;
    if (schema.contains("enum") &&
        std::find(schema["enum"].begin(), schema["enum"].end(), value) == schema["enum"].end())
        return false;
    if (schema.contains("minimum") && value < schema["minimum"])
        return false;
    if (schema.contains("pattern")) {
        const auto& text = value.get_ref<const std::string&>();
        if (text.empty() || text.find_first_not_of("0123456789") != std::string::npos)
            return false;
    }
    if (value.is_object() && schema.contains("properties")) {
        for (const auto& key : schema.at("required"))
            if (!value.contains(key.get<std::string>()))
                return false;
        for (const auto& [key, item] : value.items()) {
            if (!schema["properties"].contains(key) || !valid(item, schema["properties"][key]))
                return false;
        }
    }
    if (value.is_array() && schema.contains("items")) {
        if (value.size() < schema.value("minItems", size_t(0)) ||
            value.size() > schema.value("maxItems", size_t(-1)))
            return false;
        for (const auto& item : value)
            if (!valid(item, schema["items"]))
                return false;
    }
    return true;
}

Json error(const Json& id, int code, const std::string& message) {
    return {{"jsonrpc", "2.0"}, {"id", id}, {"error", {{"code", code}, {"message", message}}}};
}
Json toolResult(Json result, bool failed = false) {
    // structuredContent must be an object (types returns an array).
    Json structured = {{"result", std::move(result)}};
    return {{"content", {{{"type", "text"}, {"text", structured.dump()}}}},
            {"structuredContent", structured},
            {"isError", failed}};
}
} // namespace

bool supportedVersion(const std::string& version) {
    return version == "2025-11-25" || version == "2025-06-18";
}

Response dispatch(const std::string& body, const Call& call) {
    Json message;
    try {
        message = Json::parse(
            body,
            [](int depth, Json::parse_event_t, Json&) {
                if (depth > 64)
                    throw Error("invalid_request", "JSON nesting exceeds 64 levels");
                return true;
            },
            false);
    } catch (const Error& e) {
        return {400, error(nullptr, -32600, e.what())};
    }
    if (message.is_discarded())
        return {400, error(nullptr, -32700, "Parse error")};
    if (!message.is_object() || message.value("jsonrpc", Json()) != "2.0")
        return {400, error(nullptr, -32600, "Invalid Request")};
    const auto id = message.value("id", Json());
    const bool hasId = message.contains("id");
    if (hasId && !id.is_string() && !id.is_number_integer())
        return {400, error(nullptr, -32600, "Request id must be a string or integer")};
    // No server-to-client requests are emitted; accept well-formed client
    // responses and discard them as required by the HTTP transport.
    if (!message.contains("method") && hasId && (message.contains("result") != message.contains("error"))) {
        if (message.contains("error") &&
            (!message["error"].is_object() || !message["error"].contains("code") ||
             !message["error"]["code"].is_number_integer() || !message["error"].contains("message") ||
             !message["error"]["message"].is_string()))
            return {400, error(nullptr, -32600, "Invalid error response")};
        return {202, nullptr};
    }
    if (!message.contains("method") || !message["method"].is_string() || message.contains("result") ||
        message.contains("error") || (message.contains("params") && !message["params"].is_object()))
        return {400, error(nullptr, -32600, "Invalid Request")};
    // Notifications (including initialized/cancelled) have no response and
    // must never execute tools, even if sent with a request method name.
    if (!hasId)
        return {202, nullptr};
    const std::string method = message["method"];
    const auto params = message.value("params", Json::object());
    Json result;
    if (method == "initialize") {
        if (!params.contains("protocolVersion") || !params["protocolVersion"].is_string() ||
            !params.contains("capabilities") || !params["capabilities"].is_object() ||
            !params.contains("clientInfo") || !params["clientInfo"].is_object() ||
            !params["clientInfo"].contains("name") || !params["clientInfo"]["name"].is_string() ||
            !params["clientInfo"].contains("version") || !params["clientInfo"]["version"].is_string())
            return {200, error(id, -32602,
                               "Expected protocolVersion, capabilities and clientInfo (name, version)")};
        const std::string requested = params["protocolVersion"];
        result = {
            {"protocolVersion", supportedVersion(requested) ? requested : "2025-11-25"},
            {"capabilities", {{"tools", {{"listChanged", false}}}}},
            {"serverInfo", {{"name", "sqrctl"}, {"version", "0.1.0"}}},
            {"instructions",
             "SQRCTL edits affect the shared synth patch and connected editors. "
             "Inspect sqrctl_types and sqrctl_snapshot before editing. Use expectedRevision for changes. "
             "Native playback requires audio.live from sqrctl_hello. No filesystem or shell access is "
             "exposed."}};
    } else if (method == "ping") {
        result = Json::object();
    } else if (method == "tools/list") {
        if (params.contains("cursor"))
            return {200, error(id, -32602, "This tool catalog has no continuation cursor")};
        result = {{"tools", Json::array()}};
        for (const auto& tool : tools())
            result["tools"].push_back(tool.definition);
    } else if (method == "tools/call") {
        if (!params.contains("name") || !params["name"].is_string() ||
            (params.contains("arguments") && !params["arguments"].is_object()))
            return {200, error(id, -32602, "Expected tool name and object arguments")};
        const auto it = std::find_if(tools().begin(), tools().end(), [&](const Tool& tool) {
            return tool.definition["name"] == params["name"];
        });
        if (it == tools().end())
            return {200, error(id, -32602, "Unknown tool")};
        const auto arguments = params.value("arguments", Json::object());
        try {
            if (!valid(arguments, it->definition["inputSchema"]))
                throw Error("invalid_arguments", "Arguments do not match this tool's inputSchema");
            if (std::string(it->method) == "transport" && arguments["action"] == "seek" &&
                !arguments.contains("beat"))
                throw Error("invalid_arguments", "seek requires beat");
            result = toolResult(call(it->method, arguments));
        } catch (const Error& e) {
            result = toolResult({{"error", {{"code", e.code}, {"message", e.what()}}}}, true);
        } catch (const std::exception&) {
            result = toolResult(
                {{"error", {{"code", "internal_error"}, {"message", "Engine request failed"}}}}, true);
        }
    } else {
        return {200, error(id, -32601, "Method not found")};
    }
    return {200, {{"jsonrpc", "2.0"}, {"id", id}, {"result", result}}};
}
} // namespace sqrctl::mcp
