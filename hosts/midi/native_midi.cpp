#include "native_midi.hpp"
#include <algorithm>

namespace sqrctl {
NativeMidi::NativeMidi(std::unique_ptr<MidiBackend> backend, Request request, Notify notify)
    : backend_(std::move(backend)), request_(std::move(request)), notify_(std::move(notify)) {}
NativeMidi::~NativeMidi() {
    for (auto& [id, binding] : bindings_)
        stop(binding);
}
bool NativeMidi::active() const {
    return !bindings_.empty();
}
void NativeMidi::stop(Binding& binding) noexcept {
    try {
        binding.port->silence();
    } catch (...) {
    }
}
Json NativeMidi::devices() {
    return {{"devices", backend_->devices()}};
}
Json NativeMidi::bind(const std::string& session, const Json& params) {
    const std::string id = params.at("nodeId"), key = params.at("deviceKey"),
                      direction = params.at("direction");
    const auto snapshot = request_("@native-midi", "snapshot", Json::object());
    const auto& nodes = snapshot.at("nodes");
    auto node = std::find_if(nodes.begin(), nodes.end(), [&](const auto& n) { return n.at("id") == id; });
    if (node == nodes.end() || node->at("type") != (direction == "input" ? "midi.input" : "midi.output") ||
        (direction != "input" && direction != "output"))
        throw Error("invalid_device", "Select a matching MIDI endpoint node first");
    const auto& data = node->at("data");
    if (data.value("available", false) && data.value("owner", std::string()) != session &&
        !params.value("takeOver", false))
        throw Error("ownership", "Device belongs to another session");
    for (const auto& [other, binding] : bindings_)
        if (other != id && binding.key == key)
            throw Error("device_busy",
                        "This native device is already assigned to another node. Release it there first.");
    const auto inventory = backend_->devices();
    auto device = std::find_if(inventory.begin(), inventory.end(), [&](const auto& d) {
        return d.at("id") == key && d.at("direction") == direction;
    });
    if (device == inventory.end())
        throw Error("invalid_device", "Native device is no longer available. Refresh the device list.");
    auto previous = bindings_.find(id);
    const bool reuse = previous != bindings_.end() && previous->second.key == key;
    auto port = reuse ? nullptr : backend_->open(key, direction);
    auto registration = params;
    registration["provider"] = "native";
    registration["deviceName"] = device->at("name");
    auto result = request_(session, "device.register", registration);
    if (previous != bindings_.end()) {
        stop(previous->second);
        if (reuse)
            port = std::move(previous->second.port);
        bindings_.erase(previous);
    }
    uint32_t discarded;
    for (unsigned count = 0; count < 1024 && port->read(discarded); ++count) {
    }
    port->overflow();
    bindings_.emplace(id, Binding{session, key, node->at("incarnation"), direction, 0, std::move(port)});
    return result;
}
void NativeMidi::reconcile(const Json& document) {
    const auto& nodes = document.at("nodes");
    for (auto it = bindings_.begin(); it != bindings_.end();) {
        const auto& [id, b] = *it;
        auto node = std::find_if(nodes.begin(), nodes.end(), [&](const auto& n) { return n.at("id") == id; });
        if (node == nodes.end() || node->at("incarnation") != b.incarnation ||
            !node->at("data").value("available", false) ||
            node->at("data").value("owner", std::string()) != b.session ||
            node->at("data").value("deviceKey", std::string()) != b.key) {
            stop(it->second);
            it = bindings_.erase(it);
        } else
            ++it;
    }
}
void NativeMidi::deliver(const std::string& session, const Json& event) {
    const auto kind = event.value("event", std::string());
    if (kind == "midi.panic" || kind == "resync_required") {
        for (auto& [id, b] : bindings_)
            if (b.session == session)
                stop(b);
    } else if (kind == "midi.output") {
        auto it = bindings_.find(event.value("nodeId", std::string()));
        if (it != bindings_.end() && it->second.session == session && it->second.direction == "output") {
            try {
                it->second.port->send(event.at("data"));
            } catch (const std::exception& error) {
                stop(it->second);
                // Do not re-enter engine polling here; service() releases failed ports.
                it->second.key.clear();
                notify_(session,
                        {{"v", 1}, {"kind", "event"}, {"event", "midi.error"}, {"message", error.what()}});
            }
        }
    }
}
void NativeMidi::disconnect(const std::string& session) {
    for (auto it = bindings_.begin(); it != bindings_.end();)
        if (it->second.session == session) {
            stop(it->second);
            it = bindings_.erase(it);
        } else
            ++it;
}
void NativeMidi::service() {
    if (bindings_.empty())
        return;
    Json inventory;
    auto now = std::chrono::steady_clock::now();
    if (now - last_scan_ > std::chrono::seconds(1)) {
        try {
            inventory = backend_->devices();
        } catch (...) {
            inventory = Json::array();
        }
        last_scan_ = now;
    }
    for (auto it = bindings_.begin(); it != bindings_.end();) {
        const auto id = it->first;
        auto& b = it->second;
        try {
            if (b.key.empty() || b.port->overflow() ||
                (inventory.is_array() && std::none_of(inventory.begin(), inventory.end(),
                                                      [&](const auto& d) { return d.at("id") == b.key; })))
                throw Error("device_disconnected",
                            "Native MIDI disconnected or overflowed; the device was released.");
            Json events = Json::array();
            uint32_t data;
            while (events.size() < 128 && b.port->read(data))
                events.push_back({{"data", data}});
            if (!events.empty())
                request_(b.session, "midi.send",
                         {{"nodeId", id}, {"sequence", std::to_string(++b.sequence)}, {"events", events}});
            ++it;
        } catch (const std::exception& error) {
            const auto session = b.session;
            stop(b);
            it = bindings_.erase(it);
            try {
                request_(session, "device.unregister", {{"nodeId", id}});
            } catch (...) {
                try {
                    request_(session, "transport", {{"action", "panic"}});
                } catch (...) {
                }
            }
            notify_(session, {{"v", 1},
                              {"kind", "event"},
                              {"event", "midi.error"},
                              {"nodeId", id},
                              {"message", error.what()}});
        }
    }
}
} // namespace sqrctl
