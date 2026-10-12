#pragma once
#include "render.hpp"
#include <chrono>
#include <map>

namespace sqrctl {
// 150 ms at the highest supported rate leaves room to trigger a 100 ms scope.
constexpr size_t monitor_edges = 256, monitor_scopes = 4, monitor_samples = 32768, monitor_midi_events = 512;
struct MeterReading {
    uint64_t key{};
    float peak{}, rms{}, value{};
    uint32_t events{}, message{}, channels{};
    std::array<float, 2> peaks{}, rms_channels{};
    uint32_t clips{};
};
struct ScopeReading {
    uint64_t key{};
    uint32_t count{}, channels{};
    float sample_rate{};
    std::array<std::array<float, monitor_samples>, 2> samples{};
    bool midi{};
    uint64_t generation{}, total{};
    uint32_t event_count{};
    struct Midi { uint64_t frame{}, source{}, origin{}; uint32_t message{}; };
    std::array<Midi, monitor_midi_events> events{};
};
struct MonitorFrame {
    uint64_t frame{}, revision{};
    uint32_t count{};
    std::array<MeterReading, monitor_edges> meters{};
    std::array<ScopeReading, monitor_scopes> scopes{};
};
struct MonitorResult {
    struct Edge {
        ProbeSpec probe;
        MeterReading reading;
        bool ready{};
    };
    uint64_t frame{};
    bool limited{};
    std::vector<Edge> edges;
    // Control-thread view, valid until the next read; keep large captures off the stack.
    const ScopeReading* scope{};
};
// One control producer/consumer and one render producer/consumer. All callback
// storage is fixed and allocated with the renderer, never in process().
class Monitor {
    struct Config {
        uint32_t count{};
        std::array<uint64_t, monitor_edges> keys{};
        std::array<uint64_t, monitor_scopes> scopes{};
        bool operator==(const Config&) const = default;
    };
    struct Watch {
        std::vector<std::string> ids;
        std::string scope;
        std::chrono::steady_clock::time_point time;
    };
    struct Meter {
        const ProbeSpec* probe{};
        MeterReading reading;
        double squares{};
        uint32_t samples{};
        std::array<double, 2> channel_squares{};
        std::array<uint32_t, 2> channel_samples{};
        uint64_t voice{};
    };
    struct Scope {
        uint64_t key{}, voice{};
        uint32_t cursor{}, count{}, channels{};
        bool midi{};
        uint64_t total{};
        std::array<ScopeReading::Midi, monitor_midi_events> events{};
        std::array<std::array<float, monitor_samples>, 2> ring{};
        std::array<std::array<float, render_quantum>, 2> block{};
    };
    std::map<std::string, ProbeSpec> catalog_;
    std::map<std::string, Watch> watches_;
    Config sent_, config_;
    SpscQueue<Config, 4> requests_;
    SpscQueue<MonitorFrame, 3> frames_;
    MonitorFrame latest_, publication_;
    std::atomic<uint64_t> until_{};
    std::array<Meter, monitor_edges> meters_{};
    std::array<Scope, monitor_scopes> scopes_{};
    const PlanSpec* bound_{};
    uint32_t count_{}, elapsed_{}, capture_samples_{};
    uint64_t generation_{};
    float sample_rate_{48000};
    bool running_{};
    void bind(const PlanSpec&) noexcept;

  public:
    void prepare(const PlanSpec&); // Control thread, before plan submission.
    MonitorResult read(const std::string& session, const std::vector<std::string>& edges,
                       const std::string& scope, uint64_t frame);
    void begin(const PlanSpec&, uint64_t frame) noexcept;
    void capture(int32_t instrument, const std::vector<float*>& buffers, uint32_t frames,
                 uint64_t voice = 0) noexcept;
    void midi(const Event&, uint64_t frame) noexcept;
    void silence(uint64_t source, uint64_t origin, uint64_t frame) noexcept;
    void end(const PlanSpec&, uint32_t frames, uint64_t frame) noexcept;
};
} // namespace sqrctl
