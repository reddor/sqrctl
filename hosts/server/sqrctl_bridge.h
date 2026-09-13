#pragma once
// SQRCTL <-> WebSocket bridge for the native server.
//
// Each WebSocket client maps to one engine session. The engine is single
// threaded (control on the event loop), so every submit/poll happens on the
// thread that received the message — which is this one. Cross-client
// subscription events are pushed by pollAll(), which drains every client's
// outbox after any submit (this is what makes multiple editors converge on one
// document — the engine itself does the relay/replication).
#include "httpserver.h"
#include "native_midi.hpp"
#include "sqrctl/c_api.h"
#include <map>
#include <string>

class SqrctlBridge;

// A WebSocket client that bridges to the SQRCTL engine.
class SqrctlClient : public HTTPServerClient {
  public:
    SqrctlClient(EventLoop* parent, const HTTPServerSettings* settings, SqrctlBridge* bridge,
                 SocketHandle socket, sockaddr* addr, SocketLength len)
        : HTTPServerClient(parent, settings, socket, addr, len), bridge(bridge) {}

    // A text frame from the editor: submit it to the engine and forward the
    // resulting response(s) back over the WebSocket.
    virtual void websocketMessage(std::string message) override;

    // Upgrade a WebSocket handshake request (called from processRequest before
    // it would try to serve a static file). Returning true means handled.
    virtual bool urlHandler() override {
        if (header.uri == "/sqrctl.config.json") {
            response.addHeader("Cache-Control", "no-store");
            sendContent("application/json", R"({"wsUrl":"/sqrctl","localEngine":false})");
            return true;
        }
        if (header.uri == "/sqrctl" && canWebsocket()) {
            upgradeWebsocket();
            return true;
        }
        return false;
    }

    // Public so the bridge (a different class) can push a frame to this client.
    void emit(const char* text) {
        sendWS(std::string(text), /*binary=*/false, /*flush=*/true);
    }

    SqrctlBridge* bridge;

    // Unregister from the bridge before the base class schedules delete,
    // so pollAll() doesn't dereference a freed client. Defined below
    // SqrctlBridge so the type is complete.
    virtual void onSocketClosed() override;
};

// One engine, shared by all clients. Maps each client to a session and drains
// every client's outbox so subscription events reach all editors.
class SqrctlBridge {
  private:
    void* engine;
    std::map<SqrctlClient*, std::string> clients;
    uint64_t counter = 0;
    uint64_t request_counter = 0;
    bool live;
    std::unique_ptr<sqrctl::NativeMidi> midi;
    std::vector<std::pair<std::string, sqrctl::Json>> deferred;
    sqrctl::Json request(const std::string& session, const std::string& method, const sqrctl::Json& params) {
        const auto id = "native-midi-" + std::to_string(++request_counter);
        auto message = sqrctl::Json{
            {"v", 1}, {"kind", "request"}, {"requestId", id}, {"method", method}, {"params", params}};
        sqr_submit(engine, session.c_str(), message.dump().c_str());
        while (const char* text = sqr_poll(engine, session.c_str())) {
            auto response = sqrctl::Json::parse(text);
            if (response.value("requestId", std::string()) == id) {
                if (!response.at("ok"))
                    throw sqrctl::Error(response.at("error").at("code"), response.at("error").at("message"));
                return response.at("result");
            }
            if (session != "@native-midi")
                deferred.emplace_back(session, std::move(response));
        }
        throw sqrctl::Error("device_error", "Native MIDI engine request failed");
    }
    void emit(const std::string& session, const sqrctl::Json& message) {
        if (midi)
            midi->deliver(session, message);
        for (const auto& [client, owner] : clients)
            if (owner == session) {
                client->emit(message.dump().c_str());
                break;
            }
    }
    std::string makeSession(uint64_t n) {
        return "client-" + std::to_string(n);
    }

  public:
    SqrctlBridge(bool render, float sampleRate = 48000.f)
        : engine(sqr_create(sampleRate, render ? 1 : 0, /*follower=*/0)), live(render) {
        if (render && sqrctl::native_midi_compiled())
            midi = std::make_unique<sqrctl::NativeMidi>(
                sqrctl::make_midi_backend(),
                [this](const auto& session, const auto& method, const auto& params) {
                    return request(session, method, params);
                },
                [this](const auto& session, const auto& message) {
                    deferred.emplace_back(session, message);
                });
    }
    SqrctlBridge(const SqrctlBridge&) = delete;
    SqrctlBridge& operator=(const SqrctlBridge&) = delete;
    ~SqrctlBridge() {
        while (!clients.empty())
            clients.begin()->first->closeSocket("server shutdown");
        midi.reset();
        if (engine)
            sqr_destroy(engine);
    }
    bool ready() const {
        return engine != nullptr;
    }

    // The shared engine handle; the audio device renders its output via the C API.
    void* engineHandle() const {
        return engine;
    }

    void registerClient(SqrctlClient* c) {
        clients[c] = makeSession(counter++);
    }
    void unregisterClient(SqrctlClient* c) {
        auto it = clients.find(c);
        if (it == clients.end())
            return;
        if (midi)
            midi->disconnect(it->second);
        sqr_disconnect_session(engine, it->second.c_str());
        clients.erase(it);
    }

    // Submit one client's request, then drain every client's outbox so
    // subscription events caused by this edit reach all editors.
    void onMessage(SqrctlClient* sender, const std::string& json) {
        auto it = clients.find(sender);
        if (it == clients.end())
            return;
        const auto session = it->second;
        auto message = sqrctl::Json::parse(json, nullptr, false);
        if (message.is_object() && message.value("v", sqrctl::Json()) == 1 &&
            message.value("kind", sqrctl::Json()) == "request" && message.contains("requestId") &&
            message["requestId"].is_string()) {
            const auto method = message.value("method", sqrctl::Json());
            const auto params = message.value("params", sqrctl::Json::object());
            if (method == "device.list" || (method == "device.register" && params.is_object() &&
                                            params.value("provider", sqrctl::Json()) == "native")) {
                sqrctl::Json response = {{"v", 1}, {"kind", "response"}, {"requestId", message["requestId"]}};
                try {
                    if (!midi)
                        throw sqrctl::Error(
                            "unavailable",
                            live ? "This build has no native MIDI backend"
                                 : "Start the native server with --live to use its MIDI devices");
                    response["result"] =
                        method == "device.list" ? midi->devices() : midi->bind(session, params);
                    response["ok"] = true;
                } catch (const sqrctl::Error& error) {
                    response["ok"] = false;
                    response["error"] = {{"code", error.code}, {"message", error.what()}};
                } catch (const std::exception& error) {
                    response["ok"] = false;
                    response["error"] = {{"code", "device_error"}, {"message", error.what()}};
                }
                deferred.emplace_back(session, std::move(response));
                pollAll();
                return;
            }
        }
        // The host assigns ownership; client JSON cannot choose another session.
        sqr_submit(engine, session.c_str(), json.c_str());
        if (midi && midi->active())
            midi->reconcile(request("@native-midi", "snapshot", sqrctl::Json::object()));
        pollAll();
    }

    // Drain and forward everything queued for each client.
    // Snapshot the client list first so that a closeSocket() during poll()
    // (which may erase from clients via unregisterClient) doesn't invalidate
    // the iterator.
    void pollAll() {
        if (midi)
            midi->service();
        auto pending = std::move(deferred);
        deferred.clear();
        for (const auto& [session, message] : pending)
            emit(session, message);
        auto snapshot = clients;
        for (auto& c : snapshot) {
            c.first->checkTimeout();
            poll(c.first, c.second);
        }
        // service() also runs when no editors are connected; discard unclaimed
        // runtime MIDI output so its bounded outbox cannot accumulate.
        while (sqr_poll(engine, "@runtime")) {
        }
    }

    // Poll one client until its outbox is empty. sqr_poll returns a pointer
    // valid until the next engine call, so hand it to the socket before polling
    // again.
    void poll(SqrctlClient* c, const std::string& session) {
        if (c->getSocket() == invalidSocket)
            return;
        while (c->getSocket() != invalidSocket) {
            const char* m = sqr_poll(engine, session.c_str());
            if (!m)
                break;
            auto message = sqrctl::Json::parse(m);
            if (message.value("ok", false) && message.contains("result") && message["result"].is_object() &&
                message["result"].contains("presetFormats") && message["result"].contains("epoch"))
                message["result"]["midi"] = {
                    {"native", midi != nullptr},
                    {"reason", midi   ? ""
                               : live ? "Native MIDI backend is not included in this build."
                                      : "Start the native server with --live to use its MIDI devices."}};
            emit(session, message);
        }
    }
};

// Defined after SqrctlBridge so the (incomplete-at-declaration) type is
// complete here.
void SqrctlClient::websocketMessage(std::string message) {
    if (bridge)
        bridge->onMessage(this, message);
}

// Unregister from the bridge before the base class schedules delete,
// so pollAll() doesn't dereference a freed client.
void SqrctlClient::onSocketClosed() {
    if (bridge)
        bridge->unregisterClient(this);
    HTTPServerClient::onSocketClosed();
}
