#pragma once
#include "sqrctl/engine.hpp"
#include <functional>
#include <memory>
#include <span>

namespace sqrctl::osc {
inline constexpr size_t max_packet_bytes = 16384;
inline constexpr size_t max_messages = 64;

struct Request {
    std::string method;
    Json params;
};

// Decode and validate the entire datagram before invoking the engine. Consecutive
// parameter writes become one atomic transaction; transport remains local.
std::vector<Request> decode(std::span<const uint8_t> packet, bool live);
uint16_t parse_port(const std::string& text);
std::unique_ptr<OscOutputHost> make_output_host();
std::vector<uint8_t> encode_output(const std::string& address, const std::string& format,
                                  std::span<const float> values);

// Native-only, receive-only IPv4 UDP endpoint. Call poll() on the engine's
// control thread, never the audio callback. No worker thread or unbounded queue.
class Receiver {
    struct State;
    std::unique_ptr<State> state_;

  public:
    using Submit = std::function<void(const std::string&, const Json&)>;
    Receiver(const std::string& address, uint16_t port, bool live, Submit submit);
    ~Receiver();
    Receiver(const Receiver&) = delete;
    Receiver& operator=(const Receiver&) = delete;
    uint16_t port() const;
    void poll();
};
} // namespace sqrctl::osc
