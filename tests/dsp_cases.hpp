// Numerical and scheduling regressions shared by the native and WASM runners.
namespace {
constexpr double tau = 6.2831853071795864769;
std::vector<float> render_input(Renderer& r, const std::vector<float>& input) {
    std::vector<float> output(input.size());
    const float* in = input.data();
    float* out = output.data();
    guard_audio = true;
    r.process(&in, 1, &out, 1, uint32_t(input.size()));
    guard_audio = false;
    CHECK(audio_allocations == 0);
    return output;
}
double alias_energy(const std::vector<float>& signal, unsigned fundamental) {
    const size_t n = signal.size();
    std::vector<std::complex<double>> spectrum(signal.begin(), signal.end());
    for (size_t i = 1, j = 0; i < n; ++i) {
        size_t bit = n >> 1;
        for (; j & bit; bit >>= 1)
            j ^= bit;
        j ^= bit;
        if (i < j)
            std::swap(spectrum[i], spectrum[j]);
    }
    for (size_t length = 2; length <= n; length *= 2) {
        const auto step = std::polar(1.0, -tau / length);
        for (size_t start = 0; start < n; start += length) {
            std::complex<double> phase = 1;
            for (size_t j = 0; j < length / 2; ++j) {
                const auto a = spectrum[start + j], b = spectrum[start + j + length / 2] * phase;
                spectrum[start + j] = a + b;
                spectrum[start + j + length / 2] = a - b;
                phase *= step;
            }
        }
    }
    double energy = 0;
    for (size_t i = 1; i <= n / 2; ++i)
        if (i % fundamental != 0)
            energy += std::norm(spectrum[i]);
    return energy;
}
Json pattern_note(double beat, double duration, int pitch, int velocity = 100) {
    return {{"beat", beat}, {"duration", duration}, {"note", pitch}, {"velocity", velocity}};
}
Document sequence_document(Json data) {
    return document(Json::array({node("seq", "sequencer", Json::object(), "root", data),
                                 node("out", "midi.output"), wire("m", "seq", "out", "out", "in")}));
}
void start(Renderer& r) {
    Event e;
    e.kind = EventKind::play;
    CHECK(r.enqueue(e));
}
std::vector<Event> midi_events(Renderer& r) {
    std::vector<Event> result;
    Event e;
    while (r.poll_midi(e))
        if ((e.data & 0xf0) == 0x90 || (e.data & 0xf0) == 0x80)
            result.push_back(e);
    return result;
}
void dsp_tests() {
    test("sine interpolation accuracy", [] {
        constexpr float frequency = 48000.0f * 389 / 4096;
        auto d = document(Json::array({node("osc", "oscillator", {{"frequency", {frequency}}}),
                                       node("out", "audio.output"), wire("a", "osc", "out", "out", "in")}));
        auto r = renderer(d);
        const auto audio = render(*r, 4096, 1)[0];
        double error = 0;
        for (size_t i = 0; i < audio.size(); ++i)
            error = std::max(error, std::abs(audio[i] - std::sin(tau * 389 * i / 4096)));
        CHECK(error < 4e-7);
        // An off-grid frequency exercises interpolation, rather than table samples alone.
        d.nodes.at("osc").parameters["frequency"] = {1234.567f};
        r = renderer(d);
        const auto interpolated = render(*r, 4096, 1)[0];
        const double increment = float(1234.567f / 48000);
        for (size_t i = 0; i < interpolated.size(); ++i)
            CHECK(std::abs(interpolated[i] - std::sin(tau * increment * i)) < 4e-7);
    });
    test("saw and pulse suppress folded harmonics", [] {
        constexpr unsigned n = 4096, fundamental = 389;
        for (bool pulse : {false, true}) {
            auto d = document(Json::array(
                {node("osc", pulse ? "pulse" : "oscillator", {{"frequency", {48000.0f * fundamental / n}}},
                      "root", pulse ? Json::object() : Json{{"wave", "saw"}}),
                 node("out", "audio.output"), wire("a", "osc", "out", "out", "in")}));
            auto r = renderer(d);
            const auto audio = render(*r, n, 1)[0];
            std::vector<float> naive(n);
            for (unsigned i = 0; i < n; ++i) {
                const float phase = float((i * fundamental) % n) / n;
                naive[i] = pulse ? (phase < .5f ? 1.0f : -1.0f) : 2 * phase - 1;
            }
            const double ratio = alias_energy(audio, fundamental) / alias_energy(naive, fundamental);
            std::cout << "  " << (pulse ? "pulse" : "saw") << " folded-energy ratio " << ratio << '\n';
            CHECK(ratio < 0.15);
        }
    });
    test("ADSR exact stages, retrigger and zero durations", [] {
        auto d = document(Json::array({node("in", "audio.input", Json::object(), "root", {{"channels", 1}}),
                                       node("env", "adsr",
                                            {{"attack", {4.0f / 48000}},
                                             {"decay", {4.0f / 48000}},
                                             {"sustain", {.5f}},
                                             {"release", {4.0f / 48000}}}),
                                       node("out", "audio.output"), wire("a", "in", "out", "env", "gate"),
                                       wire("b", "env", "out", "out", "in")}));
        auto r = renderer(d);
        std::vector<float> gates(18, 1);
        std::fill(gates.begin() + 10, gates.end(), 0);
        const auto audio = render_input(*r, gates);
        const std::vector<float> expected{.25f, .5f,   .75f, 1,     .875f, .75f, .625f, .5f, .5f,
                                          .5f,  .375f, .25f, .125f, 0,     0,    0,     0,   0};
        CHECK(audio == expected);
        r = renderer(d);
        const auto retrigger = render_input(*r, {1, 1, 0, 1});
        CHECK(retrigger == std::vector<float>({.25f, .5f, .375f, .53125f}));
        d.nodes.at("env").parameters = {
            {"attack", {0}}, {"decay", {0}}, {"sustain", {.7f}}, {"release", {0}}};
        r = renderer(d);
        const auto instant = render_input(*r, {0, 1, 1, 0, 0});
        CHECK(instant == std::vector<float>({0, .7f, .7f, 0, 0}));
    });
    test("LR4 crossover splits at -6 dB and recombines with flat magnitude", [] {
        auto d = document(Json::array({
            node("in", "audio.input", Json::object(), "root", {{"channels", 1}}),
            node("split", "filter.crossover", {{"frequency", {1200}}}), node("pair", "channel.merge"),
            node("out", "audio.output"), wire("a", "in", "out", "split", "in"),
            wire("b", "split", "low", "pair", "a"), wire("c", "split", "high", "pair", "b"),
            wire("d", "pair", "out", "out", "in")}));
        for (float sr : {44100.f, 48000.f, 96000.f}) {
            auto r = std::make_unique<Renderer>();
            r->submit(std::make_unique<PreparedPlan>(decode_plan(encode_plan(compile(d, sr)))));
            constexpr unsigned frames = 2048;
            std::vector<float> impulse(frames), low(frames), high(frames);
            impulse[0] = 1;
            const float* input = impulse.data();
            float* outputs[] = {low.data(), high.data()};
            guard_audio = true;
            r->process(&input, 1, outputs, 2, frames);
            guard_audio = false;
            CHECK(audio_allocations == 0);
            for (double hz : {0., 300., 600., 1200., 2400., 4800., 18000.}) {
                std::complex<double> lo{}, hi{};
                for (unsigned j = 0; j < frames; ++j) {
                    const auto phase = std::polar(1., -tau * hz * j / sr);
                    lo += double(low[j]) * phase;
                    hi += double(high[j]) * phase;
                }
                const double ratio = std::tan(tau * hz / (2 * sr)) / std::tan(tau * 1200 / (2 * sr));
                const double expected = 1 / (1 + std::pow(ratio, 4));
                CHECK(std::abs(std::abs(lo) - expected) < 1e-4);
                CHECK(std::abs(std::abs(hi) - (1 - expected)) < 1e-4);
                CHECK(std::abs(std::abs(lo + hi) - 1) < 1e-4);
            }
        }
    });
    test("SVF response at multiple sample rates", [] {
        for (float sr : {44100.0f, 48000.0f, 96000.0f}) {
            for (const std::string mode : {"lowpass", "highpass", "bandpass", "notch"}) {
                auto d = document(
                    Json::array({node("in", "audio.input", Json::object(), "root", {{"channels", 1}}),
                                 node("f", "filter.svf", {{"cutoff", {1000}}}, "root", {{"mode", mode}}),
                                 node("out", "audio.output"), wire("a", "in", "out", "f", "in"),
                                 wire("b", "f", "out", "out", "in")}));
                auto r = std::make_unique<Renderer>();
                r->submit(std::make_unique<PreparedPlan>(compile(d, sr)));
                const auto dc = render_input(*r, std::vector<float>(4096, 1));
                CHECK(std::abs(dc.back() - ((mode == "lowpass" || mode == "notch") ? 1 : 0)) < 2e-5);
                r = std::make_unique<Renderer>();
                r->submit(std::make_unique<PreparedPlan>(compile(d, sr)));
                std::vector<float> tone(8192);
                for (size_t i = 0; i < tone.size(); ++i)
                    tone[i] = float(std::sin(tau * 1000 * i / sr));
                const auto filtered = render_input(*r, tone);
                double input_energy = 0, output_energy = 0;
                for (size_t i = 4096; i < tone.size(); ++i) {
                    input_energy += tone[i] * tone[i];
                    output_energy += filtered[i] * filtered[i];
                }
                const double gain = std::sqrt(output_energy / input_energy);
                CHECK(std::abs(gain - (mode == "notch" ? 0 : std::sqrt(.5))) < .01);
            }
        }
    });
    test("SVF remains finite under resonant cutoff sweeps", [] {
        auto d = document(Json::array(
            {node("cutoff", "audio.input", Json::object(), "root", {{"channels", 1}}),
             node("noise", "noise", {{"amplitude", {.1f}}}), node("f", "filter.svf", {{"q", {20}}}),
             node("out", "audio.output"), wire("a", "cutoff", "out", "f", "cutoff"),
             wire("b", "noise", "out", "f", "in"), wire("c", "f", "out", "out", "in")}));
        auto r = renderer(d);
        std::vector<float> sweep(48000);
        for (size_t i = 0; i < sweep.size(); ++i)
            sweep[i] = float(20 * std::pow(1100.0, .5 + .5 * std::sin(tau * i / 12000)));
        const auto audio = render_input(*r, sweep);
        double energy = 0;
        for (float sample : audio) {
            CHECK(std::isfinite(sample) && std::abs(sample) < 10);
            energy += sample * sample;
        }
        CHECK(energy > 1);
    });
    test("block and scalar scheduling preserve MIDI and parameter timing", [] {
        auto d = document(instrument());
        d.nodes.at("env").type = "adsr";
        d.nodes.at("env").parameters = {
            {"attack", {.002}}, {"decay", {.01}}, {"sustain", {.6}}, {"release", {.003}}};
        d.nodes.at("osc").data["wave"] = "saw";
        auto a = std::make_unique<Renderer>(false, 1), b = std::make_unique<Renderer>(false, 32);
        for (auto* r : {a.get(), b.get()}) {
            r->submit(std::make_unique<PreparedPlan>(compile(d)));
            Event on;
            on.source = source(d, "keyboard");
            on.frame = 7;
            on.data = 0x90 | (69 << 8) | (100 << 16);
            CHECK(r->enqueue(on));
            Event off = on;
            off.frame = 333;
            off.data = 0x80 | (69 << 8);
            CHECK(r->enqueue(off));
            Event parameter;
            parameter.frame = 91;
            parameter.kind = EventKind::parameter;
            parameter.key = parameter_key(d.nodes.at("osc"), "amplitude", 0);
            parameter.value = .2f;
            CHECK(r->enqueue(parameter));
        }
        const auto expected = render(*a, 1000, 1)[0];
        std::vector<float> actual;
        for (unsigned size : {7, 13, 1, 128, 257, 31, 563}) {
            const auto part = render(*b, size, 1)[0];
            actual.insert(actual.end(), part.begin(), part.end());
        }
        CHECK(expected.size() == actual.size());
        for (size_t i = 0; i < actual.size(); ++i)
            CHECK(std::abs(actual[i] - expected[i]) < 1e-6);
    });
    test("noise retrigger is independent of silent tail block sizes", [] {
        auto ops = instrument();
        ops.push_back(node("seq", "sequencer", Json::object(), "root",
                           {{"notes", {60, 60, 60, 60}}, {"beatsPerStep", .25}, {"gate", .3}}));
        ops.push_back(wire("seq", "seq", "out", "synth", "midi"));
        auto d = document(ops);
        d.nodes.at("osc").type = "noise";
        d.edges.erase("b");
        d.nodes.at("env").type = "adsr";
        d.nodes.at("env").parameters = {
            {"attack", {0}}, {"decay", {.04}}, {"sustain", {0}}, {"release", {.02}}};
        auto a = std::make_unique<Renderer>(false, 1), b = std::make_unique<Renderer>(false, 32);
        for (auto* r : {a.get(), b.get()}) {
            r->submit(std::make_unique<PreparedPlan>(compile(d)));
            start(*r);
        }
        const auto expected = render(*a, 50000, 1)[0];
        std::vector<float> actual;
        for (unsigned remaining = 50000; remaining;) {
            const unsigned n = std::min(remaining, 137u);
            const auto part = render(*b, n, 1)[0];
            actual.insert(actual.end(), part.begin(), part.end());
            remaining -= n;
        }
        for (size_t i = 0; i < actual.size(); ++i)
            CHECK(std::abs(actual[i] - expected[i]) < 1e-6);
    });
    test("polyphonic placements are sample timed and survive the binary codec", [] {
        auto d = sequence_document(
            {{"length", .25},
             {"notes", {pattern_note(0, .125, 60, 90), pattern_note(0, .25, 64, 70)}},
             {"clips", {{{"beat", 0}, {"repeats", 2}}, {{"beat", .75}, {"transpose", 12}}}}});
        const auto spec = compile(d);
        const auto decoded = decode_plan(encode_plan(spec));
        CHECK(spec.sequences == decoded.sequences);
        auto r = std::make_unique<Renderer>();
        r->submit(std::make_unique<PreparedPlan>(decoded));
        start(*r);
        render(*r, 24001, 1);
        const auto events = midi_events(*r);
        CHECK(events.size() == 12);
        const std::vector<uint64_t> frames{0,    0,     3000,  6000,  6000,  6000,
                                           9000, 12000, 18000, 18000, 21000, 24000};
        for (size_t i = 0; i < events.size(); ++i)
            CHECK(events[i].frame == frames[i]);
        CHECK((events[3].data & 0xf0) == 0x80 && (events[4].data & 0xf0) == 0x90);
        CHECK(((events[8].data >> 8) & 127) == 72 && ((events[8].data >> 16) & 127) == 90);
        render(*r, 30000, 1);
        CHECK(midi_events(*r).empty()); // Placements play once unless loop is explicitly enabled.
    });
    test("long sequences do not accumulate sample timing drift", [] {
        Json notes = Json::array();
        for (double beat : {0., .75, 1.5, 2., 2.75, 3.5})
            notes.push_back(pattern_note(beat, .35, 60));
        auto d = sequence_document({{"length", 4}, {"notes", notes}});
        d.nodes.at("master").parameters["bpm"] = {128};
        const auto sequence = compile(d).sequences.front();
        for (uint32_t quantum : {1u, 32u}) {
            auto r = std::make_unique<Renderer>(true, quantum);
            r->submit(std::make_unique<PreparedPlan>(compile(d)));
            start(*r);
            render(*r, 48000 * 180, 0);
            const auto events = midi_events(*r);
            CHECK(events.size() == 1152);
            for (size_t i = 0; i < events.size(); ++i) {
                const double beat =
                    4 * (i / sequence.events.size()) + sequence.events[i % sequence.events.size()].beat;
                CHECK(events[i].frame == uint64_t(std::llround(beat * 22500)));
            }
        }
    });
    test("note durations follow tempo changes in beats", [] {
        auto d = sequence_document({{"length", 2}, {"loop", false}, {"notes", {pattern_note(0, 1, 60)}}});
        auto r = renderer(d);
        start(*r);
        Event tempo;
        tempo.kind = EventKind::parameter;
        tempo.key = parameter_key(d.nodes.at("master"), "bpm", 0);
        tempo.frame = 6000;
        tempo.value = 60;
        CHECK(r->enqueue(tempo));
        render(*r, 42001, 1);
        const auto events = midi_events(*r);
        CHECK(events.size() == 2 && events[0].frame == 0 && events[1].frame > 41600 && events[1].frame <= 42000);
    });
    test("loop boundaries and plan replacement do not retrigger held notes", [] {
        auto d = sequence_document({{"length", .25}, {"notes", {pattern_note(0, .25, 60)}}});
        auto r = renderer(d);
        start(*r);
        render(*r, 1111, 1);
        CHECK(midi_events(*r).size() == 1);
        d.revision = 1;
        d.nodes.at("seq").name = "rename while playing";
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        render(*r, 4889, 1);
        CHECK(midi_events(*r).empty());
        render(*r, 1, 1);
        const auto boundary = midi_events(*r);
        CHECK(boundary.size() == 2 && boundary[0].frame == 6000 && boundary[1].frame == 6000);
        CHECK((boundary[0].data & 0xf0) == 0x80 && (boundary[1].data & 0xf0) == 0x90);
        Event stop;
        stop.kind = EventKind::stop;
        CHECK(r->enqueue(stop));
        render(*r, 12000, 1);
        midi_events(*r);
        CHECK(midi_events(*r).empty());
    });
    test("overlapping identical pitches release their own sequence voice", [] {
        auto ops = instrument();
        ops.push_back(node("seq", "sequencer", Json::object(), "root",
                           {{"length", 1},
                            {"loop", false},
                            {"notes", {pattern_note(0, .75, 60, 32), pattern_note(.25, .25, 60, 100)}}}));
        ops.push_back(wire("seq", "seq", "out", "synth", "midi"));
        auto d = document(ops);
        d.nodes.at("env").type = "adsr";
        d.nodes.at("env").parameters = {{"attack", {0}}, {"decay", {0}}, {"sustain", {1}}, {"release", {0}}};
        d.edges.at("d").from = "note";
        d.edges.at("d").output = "velocity";
        auto r = renderer(d);
        start(*r);
        const auto audio = render(*r, 18001, 1)[0];
        CHECK(std::abs(audio[0] - 32.0f / 127) < 1e-6);
        CHECK(std::abs(audio[6000] - 132.0f / 127) < 1e-6);
        CHECK(std::abs(audio[12000] - 32.0f / 127) < 1e-6);
        CHECK(audio[18000] == 0);
    });
    test("invalid patterns reject atomically and valid edits replicate", [] {
        Engine master({48000, false, false}), slave({48000, false, true});
        slave.connect_upstream();
        pump(master, slave);
        const auto original = master.document().json();
        for (const auto& data : std::vector<Json>{
                 {{"length", 1}, {"notes", {pattern_note(65536, .5, 60)}}},
                 {{"notes", {-1}}, {"channel", 16}},
                 {{"notes", {120}}, {"clips", {{{"beat", 0}, {"transpose", 12}}}}},
                 {{"notes", std::vector<int>(1024, 60)}, {"clips", {{{"beat", 0}, {"repeats", 9}}}}}}) {
            call(master, "transaction",
                 {{"operations", {node("seq", "sequencer", Json::object(), "root", data)}}}, "test", false);
            CHECK(master.document().json() == original);
        }
        edit(master, Json::array({node(
                         "seq", "sequencer", Json::object(), "root",
                         {{"length", 4}, {"notes", {pattern_note(0, 2, 60), pattern_note(0, 2, 64)}}})}));
        pump(master, slave);
        CHECK(master.document().json() == slave.document().json());
    });
}
} // namespace
