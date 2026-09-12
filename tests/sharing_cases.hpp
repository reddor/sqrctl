namespace {
PlanSpec sharing_fixture() {
    PlanSpec p;
    p.revision = 1;
    auto add = [](Program& program, Kernel kernel, std::initializer_list<int32_t> inputs = {},
                  float value = 0, uint32_t arg = 0) {
        Op op;
        op.kernel = kernel;
        op.key = 100 + program.ops.size();
        op.value = value;
        op.arg = arg;
        std::copy(inputs.begin(), inputs.end(), op.in.begin());
        program.ops.push_back(op);
    };
    add(p.root, Kernel::constant, {}, 1.3f);
    add(p.root, Kernel::constant, {}, 1);
    add(p.root, Kernel::sine, {0, 1});
    add(p.root, Kernel::instrument);
    add(p.root, Kernel::instrument, {}, 1);
    p.root.outputs = {3, 4};
    InstrumentSpec inst;
    inst.key = 55;
    inst.voices = 4;
    inst.inputs = {2};
    auto& v = inst.program;
    add(v, Kernel::external);               // 0
    add(v, Kernel::constant, {}, 400);      // 1
    add(v, Kernel::multiply, {0, 1});       // 2
    add(v, Kernel::parameter, {}, 1500);    // 3
    add(v, Kernel::add, {2, 3});            // 4
    add(v, Kernel::parameter, {}, 1.2f);    // 5
    add(v, Kernel::note_pitch);             // 6
    add(v, Kernel::parameter, {}, .1f);     // 7
    add(v, Kernel::saw, {6, 7});            // 8
    add(v, Kernel::svf, {8, 4, 5});         // 9
    add(v, Kernel::noise, {7});             // 10
    add(v, Kernel::svf, {10, 4, 5}, 0, 1);  // 11
    add(v, Kernel::note_gate);              // 12
    add(v, Kernel::parameter, {}, .001f);   // 13
    add(v, Kernel::parameter, {}, .008f);   // 14
    add(v, Kernel::envelope, {12, 13, 14}); // 15
    add(v, Kernel::multiply, {9, 15});      // 16
    add(v, Kernel::multiply, {11, 15});     // 17
    v.outputs = {16, 17};
    p.instruments.push_back(inst);
    p.routes.push_back({1, 0, 0, {}});
    Automation lane;
    lane.key = 900;
    lane.length = .1;
    lane.loop = true;
    lane.targets = {103};
    lane.points = {{0, {1000}}, {.1, {8000}}};
    p.automation.push_back(lane);
    return p;
}
void sharing_tests() {
    test("uniform expressions share buffers but retain note-local DSP state", [] {
        auto p = sharing_fixture();
        auto prepared = std::make_unique<PreparedPlan>(p);
        auto& i = prepared->instruments[0];
        CHECK(i.shared_calls == std::vector<uint32_t>({0, 1, 2, 4}));
        CHECK(i.coefficients.groups.size() == 1);
        CHECK(i.coefficients.groups[0].spec.uses == 2);
        for (auto op : i.shared_calls)
            CHECK(i.voices[0].buffers[op] == i.voices[1].buffers[op]);
        CHECK(i.voices[0].buffers[9] != i.voices[1].buffers[9]);
        p.instruments[0].program.ops[9].in[1] = 6;
        p.instruments[0].program.ops[11].in[2] = 6;
        const auto analysis = analyze_program(p.instruments[0].program, true, 4);
        CHECK(analysis.coefficients.empty());
        for (auto kernel : {Kernel::sine, Kernel::saw, Kernel::noise, Kernel::envelope, Kernel::adsr,
                            Kernel::delay, Kernel::sample, Kernel::feedback_read, Kernel::note_pitch,
                            Kernel::note_gate, Kernel::note_velocity}) {
            Program program;
            Op op;
            op.kernel = kernel;
            program.ops.push_back(op);
            CHECK(analyze_program(program, true, 4).shared_calls.empty());
        }
        Program input;
        Op op;
        op.kernel = Kernel::audio_input;
        input.ops.push_back(op);
        CHECK(analyze_program(input, true, 4).shared_calls.size() == 1);
    });
    test("shared modulated filters match reference through stealing and live dependency edits", [] {
        auto p = sharing_fixture();
        auto shared = std::make_unique<Renderer>(), reference = std::make_unique<Renderer>();
        shared->submit(std::make_unique<PreparedPlan>(p));
        reference->submit(std::make_unique<PreparedPlan>(p, false));
        for (auto* r : {shared.get(), reference.get()}) {
            start(*r);
            for (unsigned n = 0; n < 18; ++n) {
                Event event;
                event.frame = n * 127 + 3;
                event.source = 1;
                event.data = 0x90 | ((48 + n) << 8) | ((70 + n) << 16);
                CHECK(r->enqueue(event));
                event.frame += 811;
                event.data = 0x80 | ((48 + n) << 8);
                CHECK(r->enqueue(event));
            }
        }
        double energy = 0;
        for (unsigned section = 0; section < 3; ++section) {
            const auto a = render(*shared, 1301);
            // A different callback partition must not change shared modulation or noise.
            auto b = render(*reference, 507);
            auto tail = render(*reference, 794);
            for (unsigned c = 0; c < 2; ++c) {
                b[c].insert(b[c].end(), tail[c].begin(), tail[c].end());
                for (size_t j = 0; j < a[c].size(); ++j) {
                    CHECK(std::isfinite(a[c][j]));
                    CHECK(std::abs(a[c][j] - b[c][j]) < 1e-6f);
                    energy += std::abs(a[c][j]);
                }
            }
            ++p.revision;
            for (auto index : {9, 11})
                p.instruments[0].program.ops[index].in[1] = section == 0 ? 6 : 4;
            shared->submit(std::make_unique<PreparedPlan>(p));
            reference->submit(std::make_unique<PreparedPlan>(p, false));
        }
        CHECK(energy > 1);
    });
    test("both shared filters track audio inputs and settled-to-moving coefficients", [] {
        for (auto kernel : {Kernel::filter, Kernel::svf}) {
            auto p = sharing_fixture();
            p.automation.clear();
            p.instruments[0].program.ops[0].kernel = Kernel::audio_input;
            for (auto index : {9, 11})
                p.instruments[0].program.ops[index].kernel = kernel;
            auto a = std::make_unique<Renderer>(), b = std::make_unique<Renderer>();
            for (auto* r : {a.get(), b.get()}) {
                r->submit(std::make_unique<PreparedPlan>(p, r == a.get()));
                for (unsigned n = 0; n < 4; ++n) {
                    Event e;
                    e.frame = n * 43;
                    e.source = 1;
                    e.data = 0x90 | ((60 + n) << 8) | (100 << 16);
                    CHECK(r->enqueue(e));
                }
                Event edit;
                edit.kind = EventKind::parameter;
                edit.key = 103;
                edit.frame = 401;
                edit.value = 5000;
                CHECK(r->enqueue(edit));
            }
            std::vector<float> input(4097);
            for (unsigned j = 0; j < input.size(); ++j)
                input[j] = j < 2000 ? .2f : std::sin(float(j) * .08f);
            const auto output = render_input(*a, input);
            CHECK(output == render_input(*b, input));
            CHECK(std::any_of(output.begin(), output.end(), [](float x) { return std::abs(x) > .001f; }));
        }
    });
    test("root filter coefficient sharing agrees for distinct histories and modes", [] {
        auto d =
            document(Json::array({node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
                                  node("cut", "constant", {{"value", {900}}}),
                                  node("q", "constant", {{"value", {2}}}), node("lp", "filter.svf"),
                                  node("hp", "filter.svf", Json::object(), "root", {{"mode", "highpass"}}),
                                  node("out", "audio.output"), wire("a", "input", "out", "lp", "in"),
                                  wire("b", "lp", "out", "hp", "in"), wire("c", "cut", "out", "lp", "cutoff"),
                                  wire("d", "cut", "out", "hp", "cutoff"), wire("e", "q", "out", "lp", "q"),
                                  wire("f", "q", "out", "hp", "q"), wire("g", "hp", "out", "out", "in")}));
        const auto spec = compile(d);
        CHECK(describe_plan(spec)["sharedCoefficientSets"] == 1);
        auto a = std::make_unique<Renderer>(), b = std::make_unique<Renderer>();
        a->submit(std::make_unique<PreparedPlan>(spec));
        b->submit(std::make_unique<PreparedPlan>(spec, false));
        std::vector<float> input(1001);
        input[0] = 1;
        CHECK(render_input(*a, input) == render_input(*b, input));
    });
    test("filter caches refresh when plan sample rate changes", [] {
        auto d = document(Json::array(
            {node("input", "audio.input", Json::object(), "root", {{"channels", 1}}),
             node("filter", "filter", {{"cutoff", {1500}}}), node("out", "audio.output"),
             wire("a", "input", "out", "filter", "in"), wire("b", "filter", "out", "out", "in")}));
        for (bool sharing : {false, true}) {
            auto r = std::make_unique<Renderer>();
            r->submit(std::make_unique<PreparedPlan>(compile(d, 48000), sharing));
            const float first = render_input(*r, {1})[0];
            ++d.revision;
            r->submit(std::make_unique<PreparedPlan>(compile(d, 96000), sharing));
            const float next = render_input(*r, {0})[0];
            CHECK(std::abs(next - first * std::exp(-float(tau) * 1500 / 96000)) < 1e-7f);
        }
    });
}
} // namespace
