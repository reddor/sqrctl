#include "sqrctl/engine.hpp"
#include "sqrctl/tiny_export.hpp"
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>

int main(int argc, char** argv) {
    try {
        std::string patch, output;
        double seconds = 0;
        float rate = 48000;
        for (int i = 1; i < argc; ++i) {
            const std::string arg = argv[i];
            if (arg == "--help") {
                std::cout
                    << "sqrctl_export --patch PATCH.json --out DIRECTORY --seconds N [--sample-rate HZ]\n";
                return 0;
            }
            if (i + 1 == argc)
                throw std::runtime_error("Missing value for " + arg);
            const std::string value = argv[++i];
            auto number = [&] {
                size_t end = 0;
                const double n = std::stod(value, &end);
                if (end != value.size())
                    throw std::runtime_error("Invalid number for " + arg + ": " + value);
                return n;
            };
            if (arg == "--patch")
                patch = value;
            else if (arg == "--out")
                output = value;
            else if (arg == "--seconds")
                seconds = number();
            else if (arg == "--sample-rate")
                rate = float(number());
            else
                throw std::runtime_error("Unknown argument: " + arg);
        }
        if (patch.empty() || output.empty() || !std::isfinite(seconds) || !std::isfinite(rate) ||
            seconds <= 0 || rate < 8000 || rate > 192000 || seconds * rate < 1 || seconds * rate > UINT32_MAX)
            throw std::runtime_error("Expected --patch PATCH.json --out DIRECTORY --seconds N [--sample-rate "
                                     "HZ]; rate 8000..192000, duration 1..UINT32_MAX frames");
        std::ifstream input(patch);
        if (!input)
            throw std::runtime_error("Cannot read patch: " + patch);
        sqrctl::Json json;
        input >> json;
        sqrctl::Document document;
        if (json.contains("format"))
            document = sqrctl::Document::from_json(json);
        else
            document.apply(json.at("operations"), "export");
        const auto plan = sqrctl::compile(document, rate);
        const auto result = sqrctl::export_tiny(plan, uint32_t(std::floor(seconds * rate)));
        const sqrctl::Json report = {{"format", "sqrctl.tiny-export"},
                                     {"version", 1},
                                     {"sampleRate", rate},
                                     {"frames", result.frames},
                                     {"seconds", double(result.frames) / rate},
                                     {"channels", 2},
                                     {"operations", result.operations},
                                     {"events", result.events},
                                     {"controlEvents", result.control_events},
                                     {"embeddedDataBytes", result.data_bytes},
                                     {"stateInstances", result.state_instances},
                                     {"delaySamples", result.delay_samples},
                                     {"wavetableBanks", result.wavetable_banks},
                                     {"wavetableDescriptionBytes", result.wavetable_description_bytes},
                                     {"wavetableTableBytes", result.wavetable_table_bytes},
                                     {"profile", "fixed-tempo-scalar"},
                                     {"functions", {"song_init", "song_render"}}};
        std::filesystem::create_directories(output);
        auto write = [&](const char* name, const std::string& contents) {
            std::ofstream file(std::filesystem::path(output) / name, std::ios::binary);
            file << contents;
            if (!file)
                throw std::runtime_error(std::string("Cannot write export: ") + name);
        };
        write("song.cpp", result.source);
        write("song.h", result.header);
        write("report.json", report.dump(2) + '\n');
        std::cout << report.dump() << '\n';
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
