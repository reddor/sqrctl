#include "httpserver.h"
#include "osc.hpp"
#include "serveraudio.h"
#include "sqrctl_bridge.h"
#include <csignal>
#include <filesystem>
#include <iostream>

namespace {
volatile std::sig_atomic_t running = 1;
void onSignal(int) {
    running = 0;
}

class SqrctlListener : public WebServerListener {
    SqrctlBridge& bridge_;
    const HTTPServerSettings& settings_;
    void clientAccept(SocketHandle socket, sockaddr* address, SocketLength length) override {
        auto* client = new SqrctlClient(getLoop(), &settings_, &bridge_, socket, address, length);
        bridge_.registerClient(client);
    }

  public:
    SqrctlListener(EventLoop* loop, SqrctlBridge& bridge, const HTTPServerSettings& settings)
        : WebServerListener(loop), bridge_(bridge), settings_(settings) {}
};

std::filesystem::path executablePath(const char* argument) {
#ifdef _WIN32
    std::wstring buffer(32768, L'\0');
    auto length = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
    if (length && length < buffer.size())
        return buffer.substr(0, length);
#elif defined(__linux__)
    std::error_code error;
    auto path = std::filesystem::read_symlink("/proc/self/exe", error);
    if (!error)
        return path;
#endif
    return std::filesystem::absolute(argument);
}
std::string defaultWebroot(const char* executable, bool optional = false) {
    auto directory = executablePath(executable).parent_path();
    for (const auto& path : {directory / "web", directory.parent_path() / "web",
                             directory / "../share/sqrctl/web", std::filesystem::path("web/dist")})
        if (std::filesystem::is_regular_file(path / "index.html"))
            return std::filesystem::canonical(path).string();
    if (optional)
        return {};
    throw std::runtime_error(
        "Editor not found. Build with -DSQRCTL_BUILD_WEB=ON or pass --webroot <directory>");
}
} // namespace

int main(int argc, char** argv) {
    try {
        int port = 8080;
        int oscPort = -1;
        std::string oscBind = "127.0.0.1";
        bool oscBindSet = false;
        std::string bindAddress = "127.0.0.1", webroot;
        std::vector<std::string> sampleRoots;
        bool live = false, capture = false, devices = false, mcp = false;
        std::vector<int> outputs, inputs;
        uint32_t sampleRate = 48000;
        double runSeconds = 0;
        for (int i = 1; i < argc; ++i) {
            std::string argument = argv[i];
            auto value = [&]() -> std::string {
                if (++i >= argc)
                    throw std::runtime_error("Missing value for " + argument);
                return argv[i];
            };
            auto integer = [&]() {
                auto text = value();
                size_t end = 0;
                auto number = std::stoi(text, &end);
                if (end != text.size())
                    throw std::runtime_error("Invalid value for " + argument);
                return number;
            };
            if (argument == "--port")
                port = integer();
            else if (argument == "--osc-port")
                oscPort = sqrctl::osc::parse_port(value());
            else if (argument == "--osc-bind") {
                oscBind = value();
                oscBindSet = true;
            } else if (argument == "--bind")
                bindAddress = value();
            else if (argument == "--webroot")
                webroot = value();
            else if (argument == "--sample-root")
                sampleRoots.push_back(value());
            else if (argument == "--live")
                live = true;
            else if (argument == "--mcp")
                mcp = true;
            else if (argument == "--capture")
                capture = true;
            else if (argument == "--audio-out")
                outputs.push_back(integer());
            else if (argument == "--audio-in") {
                inputs.push_back(integer());
                capture = true;
            } else if (argument == "--sample-rate")
                sampleRate = integer();
            else if (argument == "--run-seconds") {
                runSeconds = integer();
                if (runSeconds <= 0)
                    throw std::runtime_error("--run-seconds must be positive");
            } else if (argument == "--devices")
                devices = true;
            else if (argument == "--help" || argument == "-h") {
                std::cout
                    << "sqrctl_webserver [--bind IPv4] [--port 8080] [--webroot DIR]\n"
                       "  [--live] [--capture] [--audio-in N] [--audio-out N]\n"
                       "  [--sample-rate 48000] [--devices] [--run-seconds N] [--mcp]\n"
                       "  [--osc-port N [--osc-bind IPv4]] enables OSC UDP control (default 127.0.0.1).\n"
                       "--mcp enables a loopback-only Streamable HTTP endpoint at /mcp.\n"
                       "--sample-root DIR enables a read-only WAV folder in the local editor (repeatable).\n"
                       "Audio indices may be repeated; -1 selects the system default.\n"
                       "The default listen address is 127.0.0.1; use --bind 0.0.0.0 for LAN access.\n";
                return 0;
            } else
                throw std::runtime_error("Unknown option: " + argument);
        }
        if (oscBindSet && oscPort < 0)
            throw std::runtime_error("--osc-bind requires --osc-port");
        if (oscPort >= 0 && devices)
            throw std::runtime_error("OSC is unavailable with --devices");
        if (port < 0 || port > 65535)
            throw std::runtime_error("Port must be between 0 and 65535");
        if (sampleRate < 8000 || sampleRate > 384000)
            throw std::runtime_error("Invalid sample rate");
        if (devices) {
            std::cout << ServerAudio::list_devices() << '\n';
            return 0;
        }
        if (!outputs.empty())
            live = true;
        if (capture && inputs.empty())
            inputs.push_back(-1);
        if (webroot.empty())
            webroot = defaultWebroot(argv[0], mcp || oscPort >= 0);
        if (!webroot.empty() && !std::filesystem::is_directory(webroot))
            throw std::runtime_error("Webroot is not a directory: " + webroot);
        HTTPServerSettings settings{webroot.empty() ? "" : std::filesystem::canonical(webroot).string(), mcp};
        EventLoop loop;
        SqrctlBridge bridge(live || capture, float(sampleRate));
        for (const auto& root : sampleRoots) bridge.samples.add(root);
        if (!bridge.ready())
            throw std::runtime_error("Cannot create SQRCTL engine");
        ServerAudio audio(bridge.engineHandle(), float(sampleRate));
        SqrctlListener listener(&loop, bridge, settings);
        listener.listen(bindAddress, static_cast<uint16_t>(port));
        std::unique_ptr<sqrctl::osc::Receiver> osc;
        if (oscPort >= 0)
            osc = std::make_unique<sqrctl::osc::Receiver>(
                oscBind, uint16_t(oscPort), live || capture,
                [&](const auto& method, const auto& params) { bridge.oscCall(method, params); });
        if (live || capture) {
            ServerAudio::Config config;
            config.live = live;
            config.capture = inputs;
            config.playback = outputs;
            audio.start(config);
        }
        std::signal(SIGINT, onSignal);
        std::signal(SIGTERM, onSignal);
#ifndef _WIN32
        std::signal(SIGPIPE, SIG_IGN);
#endif
        std::cout << "SQRCTL listening on http://" << bindAddress << ':' << listener.port() << " ("
                  << (live || capture ? "live audio" : "control only") << ", webroot: " << settings.webroot
                  << (mcp ? ", MCP: /mcp (loopback only)" : "") << ")" << std::endl;
        if (osc)
            std::cerr << "OSC listening on udp://" << oscBind << ':' << osc->port() << std::endl;
        const auto start = std::chrono::steady_clock::now();
        while (running) {
            loop.poll();
            if (osc)
                osc->poll();
            bridge.pollAll();
            if (runSeconds &&
                std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count() >= runSeconds)
                break;
        }
        // Destruction stops audio, disconnects every engine session and closes
        // sockets before destroying the engine and then the platform event loop.
        return 0;
    } catch (const std::exception& error) {
        std::cerr << "sqrctl_webserver: " << error.what() << '\n';
        return 1;
    }
}
