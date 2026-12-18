#include "song.h"
#include "sqrctl/engine.hpp"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <iostream>
#include <vector>
#if SONG_SAMPLE_COUNT
#include "samples.h"
#include "tiny_samples.hpp"
#include <filesystem>
static_assert(SONG_SAMPLE_COUNT == 2 && SAMPLE_DRUM_HIT == 0 && SAMPLE_DRUM_HIT_2 == 1);
static const float* buffers[SONG_SAMPLE_COUNT];
static unsigned calls[SONG_SAMPLE_COUNT];
extern "C" const float* getSamplePtr(uint32_t index) {
    if (index >= SONG_SAMPLE_COUNT) std::abort();
    ++calls[index];
    return buffers[index];
}
#endif

int main(int argc, char** argv) {
    try {
        if (argc < 2)
            throw std::runtime_error("Expected patch path [reference-f32-output]");
        std::ifstream file(argv[1]);
        sqrctl::Json j;
        file >> j;
        sqrctl::Document d;
        if (j.contains("format"))
            d = sqrctl::Document::from_json(j);
        else
            d.apply(j.at("operations"), "test");
        sqrctl::Assets assets;
#if SONG_SAMPLE_COUNT
        sqrctl::Json manifest;
        const auto directory = std::filesystem::absolute(argv[0]).parent_path();
        const auto sample_dir = argc > 2 ? std::filesystem::path(argv[2]).parent_path() : directory / "tiny-tests/samples";
        std::ifstream(sample_dir / "samples.json") >> manifest;
        if (manifest.size() != SONG_SAMPLE_COUNT) throw std::runtime_error("Wrong manifest size");
        song_init();
        float silent[2048];
        song_render(silent, 1024);
        for (auto v : silent) if (v != 0) throw std::runtime_error("Null callback must silence readers");
        for (unsigned i = 0; i < SONG_SAMPLE_COUNT; ++i) {
            const auto& row = manifest.at(i);
            auto sample = fixture_sound(row.at("channels").get<uint32_t>());
            if (row.at("id") != sample.info.id || row.at("index") != i ||
                row.at("sampleRate") != sample.info.rate || row.at("frames") != sample.info.frames)
                throw std::runtime_error("Incorrect external sample metadata");
            buffers[i] = sample.pcm->data();
            assets.emplace(sample.info.id, sample);
            if (argc > 2) {
                std::ofstream out(std::string(argv[2]) + "." + std::to_string(i), std::ios::binary);
                out.write(reinterpret_cast<const char*>(buffers[i]), sample.info.bytes());
            }
        }
#endif
        auto plan = sqrctl::compile(d, SONG_SAMPLE_RATE, true, assets);
        auto reference = std::make_unique<sqrctl::Renderer>(false, 1);
        reference->submit(std::make_unique<sqrctl::PreparedPlan>(plan, false));
        auto normal = std::make_unique<sqrctl::Renderer>(false);
        normal->submit(std::make_unique<sqrctl::PreparedPlan>(plan));
        sqrctl::Event play;
        play.kind = sqrctl::EventKind::play;
        if (!reference->enqueue(play) || !normal->enqueue(play))
            throw std::runtime_error("Cannot play reference");
        std::vector<float> expected(size_t(SONG_FRAMES) * 2), actual(expected.size());
        float left[128], right[128];
        float* channels[]{left, right};
        for (uint32_t at = 0; at < SONG_FRAMES;) {
            const uint32_t count = std::min(128u, SONG_FRAMES - at);
            reference->process(nullptr, 0, channels, 2, count);
            for (uint32_t i = 0; i < count; ++i) {
                expected[(at + i) * 2] = left[i];
                expected[(at + i) * 2 + 1] = right[i];
            }
            at += count;
        }
        song_init();
        song_render(nullptr, 0);
        const uint32_t sizes[]{1, 17, 31, 128, 257, 1024};
        uint32_t block = 0;
        for (uint32_t at = 0; at < SONG_FRAMES;) {
            const auto n = std::min(sizes[block++ % 6], SONG_FRAMES - at);
            song_render(actual.data() + at * 2, n);
            at += n;
        }
        double error = 0, energy = 0, squared = 0;
        size_t first = actual.size();
        for (size_t i = 0; i < actual.size(); ++i) {
            if (!std::isfinite(actual[i]))
                throw std::runtime_error("Nonfinite tiny output");
            const auto delta = std::abs(double(actual[i]) - expected[i]);
            if (delta > 1e-5 && first == actual.size())
                first = i;
            error = std::max(error, delta);
            squared += delta * delta;
            energy += std::abs(actual[i]);
        }
        double normal_error = 0;
        for (uint32_t at = 0; at < SONG_FRAMES;) {
            const auto count = std::min(128u, SONG_FRAMES - at);
            normal->process(nullptr, 0, channels, 2, count);
            for (uint32_t i = 0; i < count; ++i) {
                normal_error = std::max(normal_error, std::abs(double(actual[(at + i) * 2]) - left[i]));
                normal_error = std::max(normal_error, std::abs(double(actual[(at + i) * 2 + 1]) - right[i]));
            }
            at += count;
        }
        if (argc > 2) {
            std::ofstream out(argv[2], std::ios::binary);
            out.write(reinterpret_cast<const char*>(expected.data()), expected.size() * sizeof(float));
        }
        std::vector<float> repeated(actual.size());
        song_init();
        song_render(repeated.data(), SONG_FRAMES);
        if (repeated != actual)
            throw std::runtime_error("Restart or callback subdivision changes output");
        float end[32];
        std::fill_n(end, 32, 1.f);
        song_render(end, 16);
#if SONG_SAMPLE_COUNT
        for (auto count : calls) if (count != 3) throw std::runtime_error("Expected one lookup per initialization");
#endif
        if (std::any_of(end, end + 32, [](float v) { return v != 0; }))
            throw std::runtime_error("Output past the export horizon is not silent");
        std::cout << sqrctl::Json({{"patch", argv[1]},
                                   {"frames", SONG_FRAMES},
                                   {"maxError", error},
                                   {"normalRendererMaxError", normal_error},
                                   {"rmsError", std::sqrt(squared / actual.size())},
                                   {"firstDifferenceFrame", first / 2},
                                   {"absoluteSum", energy},
                                   {"droppedEvents", reference->dropped_events()}})
                         .dump()
                  << '\n';
        if (error > 1e-5 || normal_error > 1e-5 || energy == 0 || reference->dropped_events() ||
            normal->dropped_events())
            return 1;
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
