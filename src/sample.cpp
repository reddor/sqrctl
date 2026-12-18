#include "sqrctl/sample.hpp"
#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <stdexcept>

namespace sqrctl {
namespace {
// SHA-256 over a stream of little-endian 32-bit words. Hash as we validate
// the PCM, without allocating a second copy or hashing WAV metadata.
class SampleHash {
    std::array<uint32_t, 8> h{0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                              0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    uint32_t w[64]{};
    uint32_t words{};
    void append(uint32_t word) {
        w[words++ % 16] = word;
        if (words % 16)
            return;
        static constexpr uint32_t k[] = {
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
        using std::rotr;
        for (int i = 16; i < 64; ++i) {
            const auto x = w[i - 15], y = w[i - 2];
            w[i] = w[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >> 3)) + w[i - 7] +
                   (rotr(y, 17) ^ rotr(y, 19) ^ (y >> 10));
        }
        auto [a, b, c, d, e, f, g, t] = h;
        for (int i = 0; i < 64; ++i) {
            const auto u = t + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
            const auto v = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (b & c) ^ (c & a));
            t = g;
            g = f;
            f = e;
            e = d + u;
            d = c;
            c = b;
            b = a;
            a = u + v;
        }
        h[0] += a;
        h[1] += b;
        h[2] += c;
        h[3] += d;
        h[4] += e;
        h[5] += f;
        h[6] += g;
        h[7] += t;
    }

  public:
    void little(uint32_t x) {
        append((x << 24) | ((x & 0xff00) << 8) | ((x >> 8) & 0xff00) | (x >> 24));
    }
    std::string finish() {
        const uint64_t bits = uint64_t(words) * 32;
        append(0x80000000);
        while (words % 16 != 14)
            append(0);
        append(uint32_t(bits >> 32));
        append(uint32_t(bits));
        std::string id = "sha256:";
        for (auto v : h)
            for (int i = 28; i >= 0; i -= 4)
                id += "0123456789abcdef"[(v >> i) & 15];
        return id;
    }
};
void check(bool valid) {
    if (!valid)
        throw std::invalid_argument(
            "Invalid or unsupported WAV (expected mono/stereo PCM16, PCM24 or float32)");
}
uint32_t le16(const uint8_t* p) {
    return p[0] | (uint32_t(p[1]) << 8);
}
uint32_t le32(const uint8_t* p) {
    return le16(p) | (le16(p + 2) << 16);
}
} // namespace

Sample make_sample(uint32_t rate, uint32_t channels, std::vector<float> pcm) {
    if (rate < 8000 || rate > 192000 || !channels || channels > 2 || pcm.empty() || pcm.size() % channels)
        throw std::invalid_argument("Invalid sample format");
    if (pcm.size() > sample_budget / sizeof(float))
        throw std::length_error("Decoded sample exceeds budget");
    const uint32_t frames = uint32_t(pcm.size() / channels);
    SampleHash hash;
    hash.little(0x31525153); // SQR1
    hash.little(rate);
    hash.little(channels);
    hash.little(frames);
    for (float& x : pcm) {
        if (!std::isfinite(x))
            throw std::invalid_argument("Non-finite PCM value");
        if (x == 0)
            x = 0; // Canonicalize signed zero.
        hash.little(std::bit_cast<uint32_t>(x));
    }
    Sample result;
    result.info = {hash.finish(), rate, channels, frames};
    result.pcm = std::make_shared<const std::vector<float>>(std::move(pcm));
    return result;
}

Sample decode_wav(std::span<const uint8_t> wav) {
    check(wav.size() >= 12 && le32(wav.data()) == 0x46464952 && le32(wav.data() + 8) == 0x45564157);
    const auto length = le32(wav.data() + 4);
    check(length >= 4 && length <= wav.size() - 8);
    auto chunks = wav.subspan(12, length - 4);
    std::span<const uint8_t> fmt, data;
    while (!chunks.empty()) {
        check(chunks.size() >= 8);
        const auto tag = le32(chunks.data()), n = le32(chunks.data() + 4);
        chunks = chunks.subspan(8);
        check(n <= chunks.size());
        if (tag == 0x20746d66) {
            check(fmt.empty() && n >= 16);
            fmt = chunks.first(n);
        } else if (tag == 0x61746164) {
            check(data.empty() && n);
            data = chunks.first(n);
        }
        chunks = chunks.subspan(n);
        if ((n & 1) && !chunks.empty())
            chunks = chunks.subspan(1);
    }
    check(!fmt.empty() && !data.empty());
    const auto type = le16(fmt.data()), channels = le16(fmt.data() + 2), rate = le32(fmt.data() + 4);
    const auto bits = le16(fmt.data() + 14), stride = bits / 8;
    check((type == 1 && (bits == 16 || bits == 24)) || (type == 3 && bits == 32));
    check((channels == 1 || channels == 2) && rate >= 8000 && rate <= 192000 &&
          le16(fmt.data() + 12) == channels * stride && data.size() % (stride * channels) == 0);
    if (data.size() / stride > sample_budget / sizeof(float))
        throw std::length_error("Decoded sample exceeds budget");
    std::vector<float> pcm(data.size() / stride);
    auto* p = data.data();
    for (auto& x : pcm) {
        if (bits == 32)
            x = std::bit_cast<float>(le32(p));
        else if (bits == 16)
            x = int16_t(le16(p)) / 32768.f;
        else
            x = (int32_t(le16(p)) + int32_t(int8_t(p[2])) * 65536) / 8388608.f;
        p += stride;
    }
    return make_sample(rate, channels, std::move(pcm));
}
} // namespace sqrctl
