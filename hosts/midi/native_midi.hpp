#pragma once
#include "sqrctl/engine.hpp"
#include <chrono>
#include <functional>
#include <memory>

namespace sqrctl {
// All methods run on the host control thread. Backends buffer their input
// callbacks; they never call the engine from a driver or audio thread.
struct MidiPort {
    virtual ~MidiPort() = default;
    virtual bool read(uint32_t&) = 0;
    virtual bool overflow() = 0;
    virtual void send(uint32_t) = 0;
    virtual void silence() = 0;
};
struct MidiBackend {
    virtual ~MidiBackend() = default;
    virtual Json devices() = 0;
    virtual std::unique_ptr<MidiPort> open(const std::string& id, const std::string& direction) = 0;
};
std::unique_ptr<MidiBackend> make_midi_backend();
bool native_midi_compiled();

class NativeMidi {
  public:
    using Request = std::function<Json(const std::string&, const std::string&, const Json&)>;
    using Notify = std::function<void(const std::string&, const Json&)>;
    NativeMidi(std::unique_ptr<MidiBackend>, Request, Notify);
    ~NativeMidi();
    Json devices();
    Json bind(const std::string& session, const Json& params);
    bool active() const;
    void reconcile(const Json& document);
    void deliver(const std::string& session, const Json& event);
    void service();
    void disconnect(const std::string& session);

  private:
    struct Binding {
        std::string session, key, incarnation, direction;
        uint64_t sequence{};
        std::unique_ptr<MidiPort> port;
    };
    std::unique_ptr<MidiBackend> backend_;
    Request request_;
    Notify notify_;
    std::map<std::string, Binding> bindings_;
    std::chrono::steady_clock::time_point last_scan_{};
    void stop(Binding&) noexcept;
};
} // namespace sqrctl
