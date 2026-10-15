#include "../server/net.h"
#include "osc.hpp"
#include <bit>
#include <cmath>

namespace sqrctl::osc {
namespace {
void string(std::vector<uint8_t>& bytes, const std::string& text) {
    bytes.insert(bytes.end(), text.begin(), text.end());
    bytes.push_back(0);
    while (bytes.size() % 4)
        bytes.push_back(0);
}
void u32(std::vector<uint8_t>& bytes, uint32_t value) {
    for (int shift = 24; shift >= 0; shift -= 8)
        bytes.push_back(uint8_t(value >> shift));
}
struct Target {
    std::string id, address, format;
    sockaddr_in destination{};
    uint64_t sent{}, failed{};
    std::string error;
};
class OutputHost final : public OscOutputHost {
    SocketHandle socket_ = invalidSocket;
    uint64_t revision_ = UINT64_MAX;
    std::map<uint64_t, Target> targets_;

    void reconcile(const Document& document) {
        if (revision_ == document.revision)
            return;
        std::map<uint64_t, Target> targets;
        for (const auto& [id, node] : document.nodes) {
            if (node.type != "osc.output" || !node.data.value("enabled", false))
                continue;
            const auto key = osc_output_key(node);
            if (auto previous = targets_.find(key); previous != targets_.end()) {
                targets.emplace(key, std::move(previous->second));
                continue;
            }
            Target target;
            target.id = id;
            target.address = node.data.value("address", std::string("/value"));
            target.format = node.data.value("format", std::string("float"));
            target.destination.sin_family = AF_INET;
            target.destination.sin_port = htons(uint16_t(node.data.value("port", 9001)));
            const auto host = node.data.value("host", std::string("127.0.0.1"));
            if (inet_pton(AF_INET, host.c_str(), &target.destination.sin_addr) != 1)
                target.error = "Invalid IPv4 destination";
            targets.emplace(key, std::move(target));
        }
        targets_ = std::move(targets);
        revision_ = document.revision;
    }
    void send(const OscOutputEvent& event) {
        auto found = targets_.find(event.key);
        if (found == targets_.end())
            return; // Deleted, disabled, reconfigured or reloaded node.
        auto& target = found->second;
        try {
            const auto bytes =
                encode_output(target.address, target.format, std::span(event.values.data(), event.count));
            const auto sent =
                sendto(socket_, reinterpret_cast<const char*>(bytes.data()), int(bytes.size()), sendFlags,
                       reinterpret_cast<const sockaddr*>(&target.destination), sizeof(target.destination));
            if (sent != int(bytes.size()))
                throw std::runtime_error("UDP send failed (socket error " + std::to_string(socketError()) +
                                         ")");
            ++target.sent;
            target.error.clear();
        } catch (const std::exception& error) {
            ++target.failed;
            target.error = error.what();
        }
    }

  public:
    OutputHost() {
#ifdef _WIN32
        WSADATA data{};
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0)
            throw std::runtime_error("Cannot initialize OSC output Winsock");
#endif
        socket_ = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        if (socket_ == invalidSocket || !nonblocking(socket_)) {
            if (socket_ != invalidSocket)
                closeNativeSocket(socket_);
#ifdef _WIN32
            WSACleanup();
#endif
            throw std::runtime_error("Cannot create OSC output socket");
        }
    }
    ~OutputHost() override {
        closeNativeSocket(socket_);
#ifdef _WIN32
        WSACleanup();
#endif
    }
    void service(const Document& document, Renderer& renderer) override {
        reconcile(document);
        OscOutputEvent event;
        // Trigger events retain their order and captured values. Continuous
        // values use a separate queue and collapse to the latest per node.
        for (unsigned i = 0; i < 256 && renderer.poll_osc_output(event, true); ++i)
            send(event);
        std::map<uint64_t, OscOutputEvent> latest;
        for (unsigned i = 0; i < 1024 && renderer.poll_osc_output(event, false); ++i)
            if (targets_.contains(event.key))
                latest[event.key] = event;
        for (const auto& [key, value] : latest)
            send(value);
    }
    Json status(const Document& document, const Renderer& renderer) const override {
        auto nodes = Json::array();
        for (const auto& [id, node] : document.nodes) {
            if (node.type != "osc.output")
                continue;
            const auto found = targets_.find(osc_output_key(node));
            const bool enabled = node.data.value("enabled", false);
            const auto* target = found == targets_.end() ? nullptr : &found->second;
            nodes.push_back({{"nodeId", id},
                             {"enabled", enabled},
                             {"state", !enabled                           ? "disabled"
                                       : target && !target->error.empty() ? "error"
                                                                          : "ready"},
                             {"sent", target ? target->sent : 0},
                             {"failed", target ? target->failed : 0},
                             {"error", target ? target->error : ""}});
        }
        return {{"available", true}, {"dropped", renderer.osc_output_dropped()}, {"nodes", nodes}};
    }
};
} // namespace

std::vector<uint8_t> encode_output(const std::string& address, const std::string& format,
                                   std::span<const float> values) {
    if (values.empty() || values.size() > max_channels ||
        (format != "float" && format != "int" && format != "bool"))
        throw Error("invalid_osc", "Invalid OSC output values or format");
    std::vector<uint8_t> bytes;
    string(bytes, address);
    std::string tags = ",";
    for (auto value : values) {
        if (!std::isfinite(value))
            throw Error("invalid_osc", "OSC output requires finite values");
        tags += format == "float" ? 'f' : format == "int" ? 'i' : value != 0 ? 'T' : 'F';
    }
    string(bytes, tags);
    for (auto value : values) {
        if (format == "float")
            u32(bytes, std::bit_cast<uint32_t>(value));
        else if (format == "int") {
            const auto integer = std::round(double(value));
            if (integer < INT32_MIN || integer > INT32_MAX)
                throw Error("invalid_osc", "OSC integer output exceeds int32 range");
            u32(bytes, std::bit_cast<uint32_t>(int32_t(integer)));
        }
    }
    return bytes;
}
std::unique_ptr<OscOutputHost> make_output_host() {
    return std::make_unique<OutputHost>();
}
} // namespace sqrctl::osc
