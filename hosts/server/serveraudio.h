#pragma once
// Local audio I/O for the SQRCTL server, backed by miniaudio.
//
// The server owns one engine (render = 1) shared by every WebSocket client. The
// control thread (the epoll thread) submits/polls that engine; this class owns
// the audio devices whose callbacks render the same engine's output locally.
//
// The engine's renderer is designed for one control producer plus one audio
// consumer (atomics for plan hand-off, an SPSC queue for events), so the control
// thread and the audio thread share it safely — exactly the native host model.
//
// Topology
//   * One "clock" device drives the render. It is the single audio consumer that
//     calls sqr_process_io() on the engine's renderer. It may capture its own
//     input, play the output, and/or just pace the render.
//   * Additional capture devices are satellites: their callback only writes their
//     samples into the shared input buffer (no render).
//   * Additional playback devices are satellites: their callback only reads the
//     shared output buffer and plays it (output fan-out to several devices).
//   * The shared input/output buffers are protected by a mutex because several
//     device callbacks touch them from separate miniaudio threads.
//
// Frame counts are consistent: miniaudio's noFixedSizedCallback is left at its
// default (false), so the data callback is always fired with exactly
// `period` frames. The shared buffers are therefore laid out planar with stride
// `period`, matching sqr_process_io()'s `buffer + c*frames`, with no per-callback
// allocation and no re-pack.
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

class ServerAudio {
  public:
    struct Config {
        std::vector<int> capture;  // capture device indices (each stereo); empty = no capture.
        std::vector<int> playback; // playback device indices (fan-out); empty = default if live.
        bool live = true;          // open the audio devices at all (and whether playback happens).
        uint32_t period = 256;     // frames per callback (miniaudio keeps this consistent).
    };

    ServerAudio(void* engine, float sample_rate = 48000.f);
    ~ServerAudio();

    // Open the configured devices. Throws std::runtime_error on failure.
    void start(const Config& config);
    void stop();

    // Enumerate audio devices as a JSON string (no engine Json dependency).
    static std::string list_devices();

  private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
    void* engine_;
    float sample_rate_;
};
