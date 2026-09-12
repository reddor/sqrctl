#pragma once
#include "sqrctl/engine.hpp"
#include <memory>
class NativeHost {
    struct Impl;
    std::unique_ptr<Impl> impl_;

  public:
    explicit NativeHost(sqrctl::Engine&);
    ~NativeHost();
    void start_audio(bool capture = false, int input_index = -1, int output_index = -1);
    void midi_input(unsigned index);
    void midi_output(unsigned index);
    void service();
    static sqrctl::Json devices();
};
