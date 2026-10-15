#include "osc.hpp"
#include <bit>
#include <charconv>
#include <cmath>
#include <limits>

namespace sqrctl::osc {
namespace {
void require(bool condition, const char* message) {
    if (!condition)
        throw Error("invalid_osc", message);
}
struct Reader {
    std::span<const uint8_t> bytes;
    size_t offset = 0;

    std::span<const uint8_t> take(size_t count) {
        require(count <= bytes.size() - offset, "Truncated OSC packet");
        const auto result = bytes.subspan(offset, count);
        offset += count;
        return result;
    }
    uint32_t u32() {
        const auto data = take(4);
        return uint32_t(data[0]) << 24 | uint32_t(data[1]) << 16 | uint32_t(data[2]) << 8 | data[3];
    }
    uint64_t u64() {
        const auto high = u32();
        return uint64_t(high) << 32 | u32();
    }
    std::string string() {
        const auto begin = offset;
        while (offset < bytes.size() && bytes[offset]) {
            require(bytes[offset] < 128, "OSC strings must be ASCII");
            ++offset;
        }
        require(offset < bytes.size(), "Unterminated OSC string");
        const std::string result(reinterpret_cast<const char*>(bytes.data() + begin), offset - begin);
        const auto padding = 4 - (offset - begin) % 4;
        for (auto byte : take(padding))
            require(byte == 0, "Invalid OSC string padding");
        return result;
    }
};

double number(const Json& value) {
    require(value.is_number(), "OSC control requires a number");
    const auto result = value.get<double>();
    require(std::isfinite(result) && std::abs(result) <= std::numeric_limits<float>::max(),
            "OSC control requires a finite float-range number");
    return result;
}

void parameter(std::vector<Request>& requests, const std::string& node, const std::string& port,
               const Json& args, size_t first = 0) {
    require(!node.empty() && !port.empty(), "OSC node and port IDs must not be empty");
    require(args.size() > first && args.size() - first <= 32, "OSC parameter requires 1 to 32 values");
    auto values = Json::array();
    for (size_t i = first; i < args.size(); ++i)
        values.push_back(number(args[i]));
    if (requests.empty() || requests.back().method != "transaction")
        requests.push_back({"transaction", {{"operations", Json::array()}}});
    requests.back().params["operations"].push_back(
        {{"op", "parameter.set"}, {"nodeId", node}, {"portId", port}, {"values", values}});
}

void route(const std::string& address, const Json& args, bool live, std::vector<Request>& requests) {
    if (address == "/sqrctl/parameter") {
        require(args.size() >= 3 && args[0].is_string() && args[1].is_string(),
                "Use /sqrctl/parameter with node ID, port ID, then numeric values");
        parameter(requests, args[0], args[1], args, 2);
    } else if (address.starts_with("/sqrctl/param/")) {
        const auto path = address.substr(14);
        const auto slash = path.find('/');
        require(slash != std::string::npos && path.find('/', slash + 1) == std::string::npos,
                "Use /sqrctl/param/<nodeId>/<portId>");
        parameter(requests, path.substr(0, slash), path.substr(slash + 1), args);
    } else if (address == "/sqrctl/tempo") {
        require(args.size() == 1, "OSC tempo requires one BPM value");
        parameter(requests, "master", "bpm", args);
    } else if (address.starts_with("/sqrctl/transport/")) {
        const auto action = address.substr(18);
        require(action == "play" || action == "stop" || action == "panic" || action == "seek",
                "Unknown OSC transport action");
        Json params = {{"action", action}};
        if (action == "seek") {
            require(args.size() == 1 && number(args[0]) >= 0, "OSC seek requires a nonnegative beat");
            params["beat"] = number(args[0]);
        } else {
            require(args.size() <= 1, "OSC transport takes no arguments or one numeric button value");
            if (!args.empty() && number(args[0]) == 0)
                return; // Ignore a controller button's release event.
        }
        if (!live)
            throw Error("unavailable", "OSC transport requires native --live playback");
        requests.push_back({"transport", std::move(params)});
    } else {
        throw Error("invalid_osc", "Unknown OSC address");
    }
}

void packet(std::span<const uint8_t> bytes, bool live, std::vector<Request>& requests, size_t& messages,
            unsigned depth = 0) {
    require(!bytes.empty() && bytes.size() % 4 == 0, "Invalid OSC packet size");
    require(depth <= 8, "OSC bundle nesting limit exceeded");
    Reader reader{bytes};
    const auto address = reader.string();
    if (address == "#bundle") {
        require(depth < 8, "OSC bundle nesting limit exceeded");
        require(reader.u64() == 1, "Only immediate OSC bundles (timetag 1) are supported");
        while (reader.offset < bytes.size()) {
            const auto size = reader.u32();
            packet(reader.take(size), live, requests, messages, depth + 1);
        }
        return;
    }
    require(++messages <= max_messages, "OSC message limit exceeded");
    for (unsigned char character : address)
        require(character >= 33 && character <= 126, "OSC addresses must use printable ASCII without spaces");
    require(!address.empty() && address[0] == '/' && address.find_first_of(" #*,?[]{}") == std::string::npos,
            "OSC requires an exact address (no wildcard patterns)");
    const auto tags = reader.string();
    require(!tags.empty() && tags[0] == ',' && tags.size() <= 35, "Invalid OSC type tags");
    auto args = Json::array();
    for (size_t i = 1; i < tags.size(); ++i) {
        switch (tags[i]) {
        case 'i':
            args.push_back(std::bit_cast<int32_t>(reader.u32()));
            break;
        case 'f':
            args.push_back(std::bit_cast<float>(reader.u32()));
            break;
        case 'd':
            args.push_back(std::bit_cast<double>(reader.u64()));
            break;
        case 's':
            args.push_back(reader.string());
            break;
        case 'T':
        case 'F':
            args.push_back(tags[i] == 'T' ? 1 : 0);
            break;
        default:
            throw Error("invalid_osc", "Unsupported OSC argument type");
        }
    }
    require(reader.offset == bytes.size(), "Trailing OSC packet data");
    route(address, args, live, requests);
}
} // namespace

std::vector<Request> decode(std::span<const uint8_t> bytes, bool live) {
    require(bytes.size() <= max_packet_bytes, "OSC datagram exceeds 16384 bytes");
    std::vector<Request> requests;
    size_t messages = 0;
    packet(bytes, live, requests, messages);
    return requests;
}

uint16_t parse_port(const std::string& text) {
    unsigned value = 0;
    const auto result = std::from_chars(text.data(), text.data() + text.size(), value);
    require(result.ec == std::errc{} && result.ptr == text.data() + text.size() && value <= 65535,
            "--osc-port must be an integer between 0 and 65535");
    return static_cast<uint16_t>(value);
}
} // namespace sqrctl::osc
