#include "sqrctl/engine.hpp"
#include "sqrctl/tiny_export.hpp"
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>

namespace {
using namespace sqrctl;
struct Manifest {
    Assets assets;
    std::map<std::string, std::string> names;

    void load(const std::string& path, const Document& document) {
        const auto ids = document.sample_dependencies();
        if (!path.empty()) {
            std::ifstream input(path);
            if (!input) throw std::runtime_error("Cannot open sample manifest");
            Json list;
            input >> list;
            if (!list.is_array() || list.size() > max_samples) throw std::runtime_error("Invalid sample manifest");
            for (const auto& entry : list) {
                auto number = [&](const char* key) {
                    const auto& value = entry.at(key);
                    if (!value.is_number_unsigned() || value > UINT32_MAX)
                        throw std::runtime_error("Invalid sample descriptor number");
                    return value.get<uint32_t>();
                };
                Sample sample;
                sample.info = {entry.at("id").get<std::string>(), number("sampleRate"), number("channels"), number("frames")};
                const auto& id = sample.info.id;
                if (!sample.info.valid() || sample.info.bytes() > sample_budget || !ids.contains(id) ||
                    !assets.emplace(id, sample).second)
                    throw std::runtime_error("Invalid, duplicate or unreferenced sample descriptor");
                auto name = entry.value("name", std::string{});
                if (name.size() > 1024 || name.find_first_of("/\\") != std::string::npos)
                    throw std::runtime_error("Expected a sample name without a path");
                names.emplace(id, name.empty() ? id.substr(7, 12) : name);
            }
        }
        if (assets.size() != ids.size())
            throw std::runtime_error("Missing sample metadata. Supply --samples samples.json with a descriptor for every asset.");
    }

    std::pair<std::string, std::string> files(const TinyExport& result) const {
        Json list = Json::array();
        std::ostringstream header;
        header << "#pragma once\n#include \"song.h\"\n\n";
        std::set<std::string> taken;
        for (const auto& info : result.samples) {
            const auto& name = names.at(info.id);
            std::string label;
            bool separator = false;
            // Only emit a bounded ASCII identifier. Never copy input strings
            // into C/C++ comments, literals or preprocessor directives.
            for (char c : name.substr(0, name.find_last_of('.'))) {
                if (c >= 'a' && c <= 'z') c -= 'a' - 'A';
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
                    if (separator && !label.empty()) label += '_';
                    label += c;
                    separator = false;
                } else separator = true;
                if (label.size() >= 64) break;
            }
            const auto base = "SAMPLE_" + (label.empty() ? info.id.substr(7, 12) : label);
            auto symbol = base;
            for (unsigned n = 2; !taken.insert(symbol).second; ++n) symbol = base + "_" + std::to_string(n);
            header << "#define " << symbol << ' ' << list.size() << "u\n";
            list.push_back({{"index", list.size()}, {"id", info.id}, {"name", name}, {"symbol", symbol},
                            {"sampleRate", info.rate}, {"channels", info.channels}, {"frames", info.frames}});
        }
        header << "\n/* Required interleaved floats per index, for host-side size checks. */\n"
                  "static const uint32_t song_sample_float_counts[SONG_SAMPLE_COUNT] = {";
        for (const auto& info : result.samples) header << info.frames * info.channels << "u,";
        header << "};\n";
        return {list.dump(2) + '\n', header.str()};
    }
};
}

int main(int argc, char** argv) {
    try {
        std::string patch, output, manifest_path;
        double seconds = 0;
        float rate = 48000;
        for (int i = 1; i < argc; ++i) {
            const std::string arg = argv[i];
            if (arg == "--help") {
                std::cout
                    << "sqrctl_export --patch PATCH.json --out DIRECTORY --seconds N [--sample-rate HZ] [--samples samples.json]\n";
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
            else if (arg == "--samples")
                manifest_path = value;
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
        Manifest manifest;
        manifest.load(manifest_path, document);
        const auto plan = sqrctl::compile(document, rate, true, manifest.assets);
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
                                     {"sampleCount", result.samples.size()},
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
        if (!result.samples.empty()) {
            const auto [list, header] = manifest.files(result);
            write("samples.json", list);
            write("samples.h", header);
        }
        write("report.json", report.dump(2) + '\n');
        std::cout << report.dump() << '\n';
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
