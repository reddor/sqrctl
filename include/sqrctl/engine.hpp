#pragma once
#include "json.hpp"
#include "render.hpp"
#include <deque>
#include <map>
#include <set>
#include <stdexcept>

namespace sqrctl {
using Json = nlohmann::json;
constexpr size_t max_request_bytes = 1024 * 1024;
struct Error : std::runtime_error {
    std::string code;
    Error(std::string code_, std::string message)
        : std::runtime_error(std::move(message)), code(std::move(code_)) {}
};
struct Port {
    std::string id;
    std::string kind;
    std::vector<float> defaults;
};
struct Descriptor {
    std::string type;
    std::vector<Port> inputs;
    std::vector<Port> outputs;
};
const std::map<std::string, Descriptor>& registry();
inline uint32_t node_type_version(const std::string& type) {
    return type == "sequencer" || type == "automation" || type == "sample" ? 2 : 1;
}
struct Node {
    std::string id, type, parent;
    uint64_t incarnation{};
    Json parameters = Json::object();
    Json data = Json::object();
    std::string name;
    Json metadata = Json::object();
};
struct Edge {
    std::string id, from, output, to, input;
};
Sequence compile_sequence(const Node&);
struct Speech {
    Sequence sequence;
    std::map<std::string, Automation> controls;
};
Speech compile_speech(const Node&);
WaveLane compile_wave_bank(const Node&);
struct Document {
    std::map<std::string, Node> nodes;
    std::map<std::string, Edge> edges;
    Json data = Json::object();
    uint64_t revision{};
    uint64_t next_id{1};
    Document();
    Json json() const;
    static Document from_json(const Json&);
    std::set<std::string> sample_dependencies() const;
    std::vector<Port> inputs(const Node&) const;
    std::vector<Port> outputs(const Node&) const;
    bool descendant(const std::string& id, const std::string& ancestor) const;
    void validate(bool allow_unknown = false) const;
    std::vector<float> values(const Node&, const Port&) const;
    Json apply(const Json& operations, const std::string& session);
};
uint64_t osc_output_key(const Node&);
class OscOutputHost {
  public:
    virtual ~OscOutputHost() = default;
    virtual void service(const Document&, Renderer&) = 0;
    virtual Json status(const Document&, const Renderer&) const = 0;
};
// Native C++ host adapter for an engine created with sqr_create().
void attach_osc_output(void* handle, std::unique_ptr<OscOutputHost> host);
Automation compile_automation(const Node&);
PlanSpec compile(const Document&, float sample_rate = 48000, bool optimize = true, const Assets& assets = {},
                 bool allow_missing_samples = false);
Json describe_plan(const PlanSpec&, bool share_work = true);
Json monitor_read(Renderer*, const Json&, const std::string& session);
uint64_t parameter_key(const Node&, std::string_view port, uint32_t channel);
struct Subscription {
    std::string id, target;
    bool recursive{}, node_only{};
    uint64_t sequence{};
    Json projection;
};
struct Session {
    std::deque<Json> outbox;
    std::map<std::string, Subscription> subscriptions;
    std::map<std::string, std::pair<std::string, Json>> requests;
    std::deque<std::string> request_order;
    std::set<uint64_t> device_sequences;
    std::map<std::string, uint64_t> last_midi_sequence;
    // Node incarnation and held virtual notes, independent of device registration.
    std::map<std::string, std::pair<uint64_t, std::set<int>>> virtual_notes;
    std::map<std::string, uint64_t> control_targets;
};
struct EngineConfig {
    float sample_rate{48000};
    bool render{true};
    bool follower{};
    bool optimize{true};
    size_t outbox_limit{256};
};
class NativePlugins;
class Engine {
    EngineConfig config_;
    Document document_;
    std::unique_ptr<Renderer> renderer_;
    std::unique_ptr<NativePlugins> native_plugins_;
    std::unique_ptr<OscOutputHost> osc_output_;
    std::map<std::string, Session> sessions_;
    std::string epoch_;
    std::string upstream_epoch_;
    std::string upstream_subscription_;
    uint64_t upstream_sequence_{}, relay_counter_{}, subscription_counter_{};
    bool synchronized_{};
    std::deque<Json> upstream_outbox_;
    std::map<std::string, std::pair<std::string, Json>> relays_;
    std::map<std::string, std::pair<std::string, std::string>> relay_owners_;
    // Endpoints registered through this follower, with their authoritative owner.
    std::map<std::string, std::pair<std::string, std::string>> local_devices_;
    Json last_plan_;
    std::vector<uint8_t> plan_bytes_;
    std::vector<uint8_t> sequence_bytes_;
    Assets assets_;
    uint64_t last_active_revision_{};
    uint64_t structure_revision_{};
    bool plan_dirty_{};
    uint64_t performance_counter_{};
    Json performance_state_ = Json::object();
    Json take_ = Json::object();
    std::map<uint64_t, Json> take_open_;
    Json sequence_request(const std::string&, const Json&);
    Json take_operations() const;
    void send(const std::string&, Json);
    Json execute(const std::string&, const Json&);
    void commit(Document candidate);
    bool update_sequences(const Document& candidate);
    void publish();
    Json projection(const Subscription&) const;
    void prepare();
    void retry_assets();
    void prepare_plugins(PlanSpec&, const Document&);
    void runtime_event(Event);

  public:
    explicit Engine(EngineConfig config = {});
    ~Engine();
    void submit(const std::string& session, const Json& request);
    void submit_text(const std::string& session, std::string_view json) noexcept;
    bool poll(const std::string& session, Json&);
    void disconnect(const std::string& session);
    void service();
    // Control thread only. External renderers receive descriptors in the plan.
    void register_sample(Sample sample);
    bool release_sample(const std::string& id);
    void attach_osc_output(std::unique_ptr<OscOutputHost> host); // Before audio starts.
    // Host-only return path for a renderer on another thread/process (e.g. WASM).
    void midi_output(uint64_t source, uint64_t frame, uint32_t data);
    void midi_output_panic();
    void performance_output(const PerformanceEvent&);
    const Document& document() const {
        return document_;
    }
    Renderer* renderer() {
        return renderer_.get();
    }
    const std::vector<uint8_t>& plan_bytes();
    // Compile for a private external renderer without publishing an edit.
    std::vector<uint8_t> preview_plan(uint64_t revision, const Json& operations) const;
    const std::vector<uint8_t>& sequence_bytes() const { return sequence_bytes_; }
    void connect_upstream();
    void disconnect_upstream();
    bool poll_upstream(Json&);
    void receive_upstream(const Json&);
    bool synchronized() const {
        return synchronized_;
    }
};
} // namespace sqrctl
