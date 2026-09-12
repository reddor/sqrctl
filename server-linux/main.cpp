// SQRCTL web server: serves the built editor over HTTP and bridges each
// WebSocket connection to a SQRCTL engine session. One engine, one session per
// client; the engine's relay/replication gives multiplayer convergence.
//
// No SSL. Build with CMake (see CMakeLists.txt).
#include "httpserver.h"
#include "sqrctl_bridge.h"
#include "serveraudio.h"
#include <loguru.hpp>
#include <csignal>
#include <atomic>
#include <vector>

// A listener that creates a bridged SqrctlClient for each accepted connection
// and registers it with the shared engine bridge.
class SqrctlListener : public HTTPServerListener
{
private:
	SqrctlBridge *bridge;
	const HTTPServerSettings *settings;

protected:
	void clientAccept(EPollHandle clientSocket, sockaddr *addr, socklen_t len, bool) override
	{
		auto *c = new SqrctlClient(getThread(), settings, bridge, clientSocket, addr, len);
		bridge->registerClient(c);
	}

public:
	SqrctlListener(EPollThread *parent, SqrctlBridge *bridge, const HTTPServerSettings *settings)
	: HTTPServerListener(parent), bridge(bridge), settings(settings)
	{
	}
};

// The server thread drives the periodic poll: every tick it drains every
// client's outbox, so subscription events (including ones caused by another
// client's edit) reach all editors without waiting for a request. This runs on
// the single epoll thread, so it shares the engine's thread safely.
class ServerThread : public HTTPServerThread
{
private:
	SqrctlBridge *bridge;

protected:
	void threadTick() override { bridge->pollAll(); }

public:
	ServerThread(HTTPServerSettings *settings, SqrctlBridge *bridge) : HTTPServerThread(settings), bridge(bridge)
	{
	}
};

static std::atomic<bool> g_running{true};
static EPollThread *g_thread = nullptr;
static void onSignal(int)
{
	g_running = false;
	if (g_thread)
		g_thread->terminate();
}

int main(int argc, char **argv)
{
	int port = 8080;
	std::string webroot = ".";
	bool live = false;
	bool capture = false;
	std::vector<int> audio_out;
	std::vector<int> audio_in;
	uint32_t sample_rate = 48000;
	bool list = false;
	for (int i = 1; i < argc; i++)
	{
		std::string a = argv[i];
		if (a == "--port" && i + 1 < argc)
			port = std::stoi(argv[++i]);
		else if (a == "--webroot" && i + 1 < argc)
			webroot = argv[++i];
		else if (a == "--live")
			live = true;
		else if (a == "--capture")
			capture = true;
		else if (a == "--audio-out" && i + 1 < argc)
			audio_out.push_back(std::stoi(argv[++i]));
		else if (a == "--audio-in" && i + 1 < argc)
			audio_in.push_back(std::stoi(argv[++i]));
		else if (a == "--sample-rate" && i + 1 < argc)
			sample_rate = static_cast<uint32_t>(std::stoul(argv[++i]));
		else if (a == "--devices")
			list = true;
	}

	// Enumerate audio devices, like the native host's --devices.
	if (list)
	{
		std::cout << ServerAudio::list_devices() << "\n";
		return 0;
	}

	HTTPServerSettings settings{webroot, false, false};

	// One engine, shared by all clients. render = 1 whenever the server does
	// audio locally (playback and/or capture); otherwise control-only (audio is
	// produced by the clients).
	SqrctlBridge bridge(live || capture, float(sample_rate));
	if (!bridge.ready())
	{
		std::fprintf(stderr, "Failed to create SQRCTL engine\n");
		return 1;
	}

	// Local playback/capture: render the shared engine's output through a
	// miniaudio device, and optionally feed captured input back into it. The
	// audio callback is the single audio consumer of the engine's renderer; the
	// epoll thread is the control producer. They share the renderer safely,
	// exactly like the native host. `--audio-in` may be repeated to capture from
	// several devices (their channels are concatenated into the engine's input).
	ServerAudio audio(bridge.engineHandle(), float(sample_rate));
	if (live || capture)
	{
		ServerAudio::Config cfg;
		cfg.live = live;
		cfg.capture = audio_in;
		cfg.playback = audio_out;
		try
		{
			audio.start(cfg);
			std::string what = "Local audio started: ";
			if (live)
			{
				what += "playback";
				if (audio_out.size() > 1)
					what += " (" + std::to_string(audio_out.size()) + " devices)";
			}
			if (!audio_in.empty())
			{
				if (live)
					what += ", ";
				what += "capture (" + std::to_string(audio_in.size()) + " input device" +
					(audio_in.size() > 1 ? "s)" : ")");
			}
			what += " (sample rate " + std::to_string(sample_rate) + ")";
			LOG_S(INFO) << what;
		}
		catch (const std::exception &e)
		{
			std::fprintf(stderr, "Audio: %s\n", e.what());
			return 1;
		}
	}

	ServerThread thread(&settings, &bridge); // auto-starts the epoll loop
	g_thread = &thread;
	SqrctlListener listener(&thread, &bridge, &settings);
	listener.setListener("0.0.0.0", std::to_string(port));

	std::signal(SIGINT, onSignal);
	std::signal(SIGTERM, onSignal);

	LOG_S(INFO) << "SQRCTL web server listening on port " << port
		<< ((live || capture) ? " (live audio)" : "") << " (webroot: " << webroot << ")";

	// Block until a signal terminates the epoll loop, then join.
	while (g_running.load())
	{
		::usleep(50000);
	}
	// Stop the audio device (its thread leaves the renderer) before the engine
	// is destroyed, so the renderer has no audio consumer at destruction time.
	audio.stop();
	thread.waitFor();
	return 0;
}
