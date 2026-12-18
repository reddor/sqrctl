#pragma once
#include "sqrctl/engine.hpp"
#include "../native/sample_store.hpp"
#include <algorithm>
#include <cctype>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <thread>

namespace sqrctl {
// Optional, read-only host roots. Only the server chooses paths. The index
// owns descriptors, never renderer registrations or decoded audio.
class SampleLibrary {
    using Path = std::filesystem::path;
    struct Entry {
        Path path;
        std::string name;
        uint64_t size{};
        std::filesystem::file_time_type modified;
        SampleInfo info;
    };
    std::vector<Path> roots;
    std::mutex mutex;
    std::vector<Entry> entries;
    std::map<Path, Entry> cache; // Only accessed by the scan thread.
    size_t visited{}, skipped{}, generation{};
    bool scanning{};
    std::jthread worker;

    static std::string utf8(const Path& path) {
        const auto text = path.generic_u8string();
        return {text.begin(), text.end()};
    }
    static bool current(const Entry& e) {
        namespace fs = std::filesystem;
        std::error_code ec;
        return fs::canonical(e.path, ec) == e.path && !ec && fs::is_regular_file(e.path, ec) &&
               fs::file_size(e.path, ec) == e.size && fs::last_write_time(e.path, ec) == e.modified && !ec;
    }
    void scan(std::stop_token stop) {
        namespace fs = std::filesystem;
        std::vector<Entry> next;
        std::map<Path, Entry> updated;
        auto skip = [&] { std::lock_guard lock(mutex); ++skipped; };
        try {
            for (const auto& root : roots) {
                std::error_code ec;
                fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, ec), end;
                if (ec) { skip(); continue; }
                for (; it != end && !stop.stop_requested(); it.increment(ec)) {
                    try {
                        const auto& path = it->path();
                        if (it->is_symlink() || (it->is_directory() && fs::canonical(path) != path)) {
                            it.disable_recursion_pending();
                            continue;
                        }
                        auto ext = path.extension().string();
                        std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return char(std::tolower(c)); });
                        if (ext != ".wav" || !it->is_regular_file() || updated.contains(path)) continue;
                        { std::lock_guard lock(mutex); ++visited; }
                        Entry e{path, utf8(root.filename() / path.lexically_relative(root)), it->file_size(), it->last_write_time(), {}};
                        if (e.name.size() > 2048 || !current(e)) { skip(); continue; }
                        (void)Json(e.name).dump(); // Skip names which cannot travel as UTF-8.
                        const auto old = cache.find(path);
                        if (old != cache.end() && old->second.size == e.size && old->second.modified == e.modified)
                            e.info = old->second.info;
                        else
                            e.info = read_sample_file(path).info;
                        updated.emplace(path, e);
                        next.push_back(std::move(e));
                    } catch (const std::exception&) { it.disable_recursion_pending(); skip(); }
                }
                if (ec) skip();
                if (stop.stop_requested()) break;
            }
        } catch (const std::exception&) {
            std::lock_guard lock(mutex);
            ++skipped;
            scanning = false;
            return;
        }
        if (!stop.stop_requested()) cache.swap(updated);
        std::lock_guard lock(mutex);
        if (!stop.stop_requested()) {
            entries.swap(next);
            ++generation;
        }
        scanning = false;
    }
    Json read(const Json& params) {
        Entry e;
        {
            std::lock_guard lock(mutex);
            const auto index = params.at("index").get<size_t>();
            if (generation != params.at("generation") || index >= entries.size() || params.at("id") != entries[index].info.id)
                throw std::runtime_error("Sample list changed. Refresh the server folders.");
            e = entries[index];
        }
        const auto offset = params.at("offset").get<uint64_t>();
        if (offset >= e.size || !current(e)) throw std::runtime_error("Sample changed or unavailable. Rescan the folder.");
        std::ifstream file(e.path, std::ios::binary);
        std::vector<unsigned char> data(size_t(std::min<uint64_t>(128 * 1024, e.size - offset)));
        file.seekg(std::streamoff(offset));
        if (!file.read(reinterpret_cast<char*>(data.data()), std::streamsize(data.size())) || !current(e))
            throw std::runtime_error("Sample could not be read. Rescan the folder.");
        constexpr char hex[] = "0123456789abcdef";
        std::string text;
        text.reserve(data.size() * 2);
        for (auto v : data) {
            text += hex[v >> 4];
            text += hex[v & 15];
        }
        return {{"hex", std::move(text)}};
    }
  public:
    void add(const std::string& path) {
        namespace fs = std::filesystem;
        const auto root = fs::canonical(path);
        if (!fs::is_directory(root)) throw std::runtime_error("Expected a sample directory");
        roots.push_back(root);
    }
    bool enabled() const { return !roots.empty(); }
    Json request(const Json& params) {
        if (!enabled()) throw std::runtime_error("No server sample folders configured");
        const auto action = params.at("action").get<std::string>();
        if (action == "read") return read(params);
        std::lock_guard lock(mutex);
        if (action == "scan") {
            if (!scanning) {
                visited = skipped = 0;
                worker = std::jthread([this](std::stop_token stop) { scan(stop); });
                scanning = true;
            }
        } else if (action == "cancel") worker.request_stop();
        else if (action != "list") throw std::runtime_error("Invalid sample library action");
        Json page = Json::array();
        if (action == "list" && !scanning) {
            const size_t start = params.value("offset", size_t(0));
            for (size_t i = start; i < entries.size() && i - start < 64; ++i) {
                const auto& e = entries[i];
                page.push_back({{"index", i}, {"generation", generation}, {"path", e.name}, {"size", e.size},
                                {"id", e.info.id}, {"channels", e.info.channels}, {"rate", e.info.rate}, {"frames", e.info.frames}});
            }
        }
        return {{"generation", generation}, {"scanning", scanning}, {"visited", visited}, {"skipped", skipped},
                {"total", entries.size()}, {"items", std::move(page)}};
    }
};
} // namespace sqrctl
