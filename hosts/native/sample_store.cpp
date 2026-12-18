#include "sample_store.hpp"
#include <bit>
#include <fstream>
#include <random>
#include <stdexcept>

namespace sqrctl {
namespace fs = std::filesystem;

Sample read_sample_file(const fs::path& path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    const auto length = file.tellg();
    if (length <= 0 || length > std::streamoff(sample_budget + (1u << 20)))
        throw std::runtime_error("Cannot read sample or WAV too large: " + path.string());
    std::vector<uint8_t> bytes(static_cast<size_t>(length));
    file.seekg(0);
    if (!file.read(reinterpret_cast<char*>(bytes.data()), length))
        throw std::runtime_error("Incomplete sample: " + path.string());
    return decode_wav(bytes);
}
fs::path SampleStore::file(const std::string& id) const {
    if (root.empty() || !SampleInfo::valid_id(id))
        throw std::invalid_argument("Invalid sample ID");
    return root / (id.substr(7) + ".wav");
}
Sample SampleStore::resolve(const std::string& id) const {
    auto sample = read_sample_file(file(id));
    if (sample.info.id != id)
        throw std::runtime_error("Sample content mismatch: " + id);
    return sample;
}
void SampleStore::store(const Sample& sample) const {
    const auto& d = sample.info;
    if (!d.valid() || !sample.pcm || d.bytes() != sample.pcm->size() * sizeof(float) ||
        d.bytes() > sample_budget)
        throw std::invalid_argument("Invalid managed sample");
    const auto target = file(d.id);
    if (fs::exists(target)) {
        resolve(d.id); // Never overwrite an existing corrupt object.
        return;
    }
    fs::create_directories(root);
    const auto stage = root / (".import-" + std::to_string(std::random_device{}()));
    if (!fs::create_directory(stage))
        throw std::runtime_error("Could not stage sample");
    const auto temp = stage / "audio.wav";
    try {
        std::ofstream out(temp, std::ios::binary);
        out.exceptions(std::ios::badbit | std::ios::failbit);
        auto put = [&](uint32_t x, unsigned bytes = 4) {
            for (unsigned i = 0; i < bytes; ++i)
                out.put(char(x >> (8 * i)));
        };
        out.write("RIFF", 4);
        put(uint32_t(d.bytes()) + 36);
        out.write("WAVEfmt ", 8);
        put(16);
        put(3, 2);
        put(d.channels, 2);
        put(d.rate);
        put(d.rate * d.channels * 4);
        put(d.channels * 4, 2);
        put(32, 2);
        out.write("data", 4);
        put(uint32_t(d.bytes()));
        if constexpr (std::endian::native == std::endian::little)
            out.write(reinterpret_cast<const char*>(sample.pcm->data()), std::streamsize(d.bytes()));
        else
            for (float v : *sample.pcm)
                put(std::bit_cast<uint32_t>(v));
        out.close();
        if (read_sample_file(temp).info != d)
            throw std::runtime_error("Sample verification failed");
        fs::rename(temp, target);
    } catch (...) {
        std::error_code ignored;
        fs::remove(temp, ignored);
        fs::remove(stage, ignored);
        throw;
    }
    fs::remove(stage);
}
} // namespace sqrctl
