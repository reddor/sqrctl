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
#include "mcp.h"
#include "native_midi.hpp"
#include "osc.hpp"
#include "sqrctl/c_api.h"
#include "sample_library.hpp"
#include <chrono>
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
        if (header.uri == "/mcp")
            return mcpRequest();
        if (header.uri == "/sqrctl.config.json") {
            response.addHeader("Cache-Control", "no-store");
            sendContent("application/json", R"({"wsUrl":"/sqrctl","localEngine":false})");
            return true;
        }
        if (header.uri == "/sqrctl" && canWebsocket()) {
            sampleUploads = localRequest();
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
    bool sampleUploads{};
    bool localRequest();
    bool hasHeader(const char* wanted);

    // Unregister from the bridge before the base class schedules delete,
    // so pollAll() doesn't dereference a freed client. Defined below
    // SqrctlBridge so the type is complete.
    virtual void onSocketClosed() override;
    bool mcpRequest();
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
    // At most one bounded WAV in flight across all sessions. The editor sends
    // acknowledged chunks so neither the WebSocket nor the audio queue grows.
    struct Upload {
        std::string owner;
        std::chrono::steady_clock::time_point expires{};
        std::vector<uint8_t> bytes;
    } upload;
    sqrctl::Json sampleChunk(const std::string& session, const sqrctl::Json& params) {
        using namespace std::chrono;
        if (!params.at("offset").is_number_unsigned() || params.at("offset").get<uint64_t>() > UINT32_MAX)
            throw std::runtime_error("Invalid sample upload offset");
        const auto offset = params.at("offset").get<size_t>();
        if (!offset) {
            if (!upload.owner.empty() && upload.owner != session)
                throw std::runtime_error("Another sample import is in progress");
            upload = {};
            upload.owner = session;
        }
        if (upload.owner != session || offset != upload.bytes.size())
            throw std::runtime_error("Out-of-order sample upload");
        upload.expires = steady_clock::now() + seconds(30);
        const auto& hex = params.at("hex").get_ref<const std::string&>();
        if (hex.empty() || hex.size() % 2 || hex.size() > 256 * 1024 ||
            offset + hex.size() / 2 > sqrctl::sample_budget + 1024 * 1024)
            throw std::runtime_error("Invalid sample upload size");
        auto digit = [](char c) {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            throw std::runtime_error("Invalid sample upload data");
        };
        for (size_t i = 0; i < hex.size(); i += 2)
            upload.bytes.push_back(uint8_t(16 * digit(hex[i]) + digit(hex[i + 1])));
        if (!params.at("final").get<bool>()) return {{"received", upload.bytes.size()}};
        const auto* decoded = sqr_sample_decode(engine, upload.bytes.data(), uint32_t(upload.bytes.size()));
        upload = {};
        if (!decoded) throw std::runtime_error("WAV decode failed");
        auto result = sqrctl::Json::parse(decoded);
        if (result.contains("error")) throw std::runtime_error(result.at("error").get<std::string>());
        result.erase("pointer");
        if (!sqr_sample_finish(engine, 1)) throw std::runtime_error("Sample store full");
        return result;
    }
    std::unique_ptr<sqrctl::NativeMidi> midi;
    std::vector<std::pair<std::string, sqrctl::Json>> deferred;
    sqrctl::Json request(const std::string& session, const std::string& method, const sqrctl::Json& params) {
        const auto id = "server-" + std::to_string(++request_counter);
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
        throw sqrctl::Error("engine_error", "Server engine request failed");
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
    sqrctl::SampleLibrary samples;
    SqrctlBridge(bool render, float sampleRate = 48000.f)
        : engine(sqr_create(sampleRate, render ? 1 : 0, /*follower=*/0)), live(render) {
        if (render && engine) sqrctl::attach_osc_output(engine, sqrctl::osc::make_output_host());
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

    void oscCall(const std::string& method, const sqrctl::Json& params) {
        request("@osc", method, params);
    }

    sqrctl::Json mcpCall(const std::string& method, const sqrctl::Json& params) {
        // Stateless HTTP calls never retain subscriptions, device ownership,
        // held notes or request-replay caches after the response.
        const auto session = "@mcp-" + std::to_string(counter++);
        auto cleanup = [&] {
            sqr_disconnect_session(engine, session.c_str());
            if (midi && midi->active())
                midi->reconcile(request("@native-midi", "snapshot", sqrctl::Json::object()));
            pollAll();
        };
        sqrctl::Json result;
        try {
            if (method == "transport" && !live)
                throw sqrctl::Error("unavailable",
                                    "Start the server with --live or --capture for native playback control");
            // document.load has no revision precondition in the engine API.
            // Check on the same control thread, with no intervening requests.
            if (method == "document.load" && params.contains("expectedRevision") &&
                request(session, "hello", sqrctl::Json::object()).at("revision") != params.at("expectedRevision"))
                throw sqrctl::Error("conflict", "Document revision changed");
            result = request(session, method, params);
        } catch (...) {
            cleanup();
            throw;
        }
        cleanup();
        return result;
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
        if (upload.owner == it->second) upload = {};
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
            if (method == "sample.upload" || method == "library.samples") {
                sqrctl::Json response = {{"v", 1}, {"kind", "response"}, {"requestId", message["requestId"]}};
                try {
                    if (!sender->sampleUploads)
                        throw std::runtime_error("Open the editor on the local server to import WAV files");
                    response["result"] = method == "library.samples" ? samples.request(params) : sampleChunk(session, params);
                    response["ok"] = true;
                } catch (const std::exception& error) {
                    if (method == "sample.upload" && upload.owner == session) upload = {};
                    response["ok"] = false;
                    response["error"] = {{"code", "sample_error"}, {"message", error.what()}};
                }
                deferred.emplace_back(session, std::move(response));
                pollAll();
                return;
            }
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
        if (!upload.owner.empty() && std::chrono::steady_clock::now() >= upload.expires) upload = {};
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
                message["result"].contains("presetFormats") && message["result"].contains("epoch")) {
                message["result"]["sampleUpload"] = c->sampleUploads;
                message["result"]["sampleLibrary"] = c->sampleUploads && samples.enabled();
                message["result"]["midi"] = {
                    {"native", midi != nullptr},
                    {"reason", midi   ? ""
                               : live ? "Native MIDI backend is not included in this build."
                                      : "Start the native server with --live to use its MIDI devices."}};
            }
            emit(session, message);
        }
    }
};

bool SqrctlClient::localRequest() {
    // Validate actual peer, Host and Origin independently; never trust a
    // forwarded header or compare Origin only against an attacker-supplied Host.
    sockaddr_in peer{}, local{};
    SocketLength peerSize = sizeof(peer), localSize = sizeof(local);
    if (getpeername(getFd(), reinterpret_cast<sockaddr*>(&peer), &peerSize) != 0 ||
        getsockname(getFd(), reinterpret_cast<sockaddr*>(&local), &localSize) != 0 ||
        peer.sin_family != AF_INET || (ntohl(peer.sin_addr.s_addr) >> 24) != 127)
        return false;
    const auto port = ntohs(local.sin_port);
    const auto suffix = port == 80 ? std::string() : ":" + std::to_string(port);
    const auto host = header.getHeader("Host");
    const auto origin = header.getHeader("Origin");
    const bool validHost = host == "127.0.0.1" + suffix || host == "localhost" + suffix ||
        (port == 80 && (host == "127.0.0.1:80" || host == "localhost:80"));
    const bool validOrigin = origin == "http://127.0.0.1" + suffix || origin == "http://localhost" + suffix ||
        (port == 80 && (origin == "http://127.0.0.1:80" || origin == "http://localhost:80"));
    return validHost && (!hasHeader("origin") || validOrigin);
}

bool SqrctlClient::hasHeader(const char* wanted) {
    return std::any_of(header.headers.begin(), header.headers.end(), [&](const auto& entry) {
        auto name = entry.name;
        std::transform(name.begin(), name.end(), name.begin(),
                       [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return name == wanted;
    });
}

bool SqrctlClient::mcpRequest() {
    response.addHeader("Cache-Control", "no-store");
    if (!serverSettings().mcp) {
        sendStatusCode(404);
        return true;
    }
    if (!localRequest()) {
        sendStatusCode(403);
        return true;
    }
    const auto version = header.getHeader("MCP-Protocol-Version");
    if (hasHeader("mcp-protocol-version") && !sqrctl::mcp::supportedVersion(version)) {
        sendStatusCode(400);
        return true;
    }
    if (header.method != "POST") {
        response.addHeader("Allow", "POST");
        sendStatusCode(405); // No standalone SSE stream or session deletion.
        return true;
    }
    auto contentType = header.getHeader("Content-Type");
    contentType = contentType.substr(0, contentType.find(';'));
    while (!contentType.empty() && contentType.back() == ' ')
        contentType.pop_back();
    std::transform(contentType.begin(), contentType.end(), contentType.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    if (contentType != "application/json") {
        sendStatusCode(415);
        return true;
    }
    const auto result = sqrctl::mcp::dispatch(requestBody, [this](const auto& method, const auto& params) {
        return bridge->mcpCall(method, params);
    });
    sendContent(result.status == 202 ? "" : "application/json", result.body.is_null() ? "" : result.body.dump(),
                result.status == 202 ? "202 Accepted" : result.status == 400 ? "400 Bad Request" : "200 OK");
    return true;
}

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
