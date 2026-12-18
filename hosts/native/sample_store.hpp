#pragma once
#include "sqrctl/sample.hpp"
#include <filesystem>

namespace sqrctl {
// File IO belongs on a host control thread. Patch data supplies only a digest.
Sample read_sample_file(const std::filesystem::path& path);
class SampleStore {
    std::filesystem::path root;
    std::filesystem::path file(const std::string& id) const;

  public:
    explicit SampleStore(std::filesystem::path directory) : root(std::move(directory)) {}
    Sample resolve(const std::string& id) const;
    void store(const Sample& sample) const;
};
} // namespace sqrctl
