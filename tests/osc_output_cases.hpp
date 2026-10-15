namespace {
void osc_output_tests() {
    test("OSC outputs are portable silent sinks until a native host attaches", [] {
        auto d = document(
            Json::array({node("send", "osc.output", {{"value", {.25, .75}}}, "root", {{"enabled", true}})}));
        const auto plan = compile(d);
        CHECK(plan.osc_outputs.size() == 1);
        CHECK(decode_plan(encode_plan(plan)).osc_outputs.empty());
        auto r = renderer(d);
        CHECK(render(*r, 64)[0][0] == 0);
        OscOutputEvent event;
        CHECK(!r->poll_osc_output(event, false));
        Engine e;
        CHECK(!call(e, "osc.output.status")["result"]["available"]);
        CHECK(!call(e, "hello")["result"]["osc"]["output"]);
    });
    test("OSC continuous controls capture all channels at a bounded sample rate", [] {
        auto d = document(Json::array({node("send", "osc.output", {{"value", {.25, .75}}}, "root",
                                            {{"enabled", true}, {"rate", 60}})}));
        auto r = renderer(d);
        r->enable_osc_output();
        render(*r, 1601);
        OscOutputEvent event;
        for (uint64_t frame : {0, 800, 1600}) {
            CHECK(r->poll_osc_output(event, false));
            CHECK(event.frame == frame && event.count == 2);
            CHECK(event.values[0] == .25f && event.values[1] == .75f);
        }
        CHECK(!r->poll_osc_output(event, false));
        CHECK(r->osc_output_dropped() == 0);
    });
    test("OSC trigger captures one-sample pulses and preserves state across graph edits", [] {
        auto d = document(Json::array(
            {node("input", "audio.input"),
             node("send", "osc.output", Json::object(), "root", {{"enabled", true}, {"mode", "trigger"}}),
             wire("value", "input", "out", "send", "value"),
             wire("trigger", "input", "out", "send", "trigger")}));
        // audio.input is stereo by default; select the first channel for the trigger.
        d.apply(Json::array({node("mono", "channel.map", Json::object(), "root", {{"channels", {0}}}),
                             {{"op", "disconnect"}, {"id", "trigger"}},
                             wire("map", "input", "out", "mono", "in"),
                             wire("trigger", "mono", "out", "send", "trigger")}),
                "test");
        auto r = renderer(d);
        r->enable_osc_output();
        std::array<float, 32> values{};
        values[1] = .5f;
        values[5] = 2;
        values[31] = 3;
        const float* inputs[] = {values.data()};
        guard_audio = true;
        r->process(inputs, 1, nullptr, 0, 32);
        guard_audio = false;
        CHECK(audio_allocations == 0);
        OscOutputEvent event;
        for (uint64_t frame : {1, 5, 31}) {
            CHECK(r->poll_osc_output(event, true));
            CHECK(event.frame == frame && event.values[0] == values[frame]);
        }
        CHECK(!r->poll_osc_output(event, true));
        d.apply(Json::array({node("unrelated", "constant")}), "test");
        r->submit(std::make_unique<PreparedPlan>(compile(d)));
        values.fill(1);
        guard_audio = true;
        r->process(inputs, 1, nullptr, 0, 32);
        guard_audio = false;
        CHECK(audio_allocations == 0);
        CHECK(!r->poll_osc_output(event, true)); // Held high across plan activation.
    });
    test("OSC trigger overflow is bounded and does not consume continuous capacity", [] {
        PlanSpec plan;
        plan.root.ops = {{Kernel::audio_input, 1}, {Kernel::constant, 2, {}, .5f}};
        plan.osc_outputs = {{1, {1}, 0, 800, true}, {2, {1}, 0, 200, false}};
        Renderer r;
        r.enable_osc_output();
        r.submit(std::make_unique<PreparedPlan>(plan));
        std::vector<float> samples(3000);
        for (size_t i = 0; i < samples.size(); ++i)
            samples[i] = float(i % 2);
        const float* inputs[] = {samples.data()};
        guard_audio = true;
        r.process(inputs, 1, nullptr, 0, uint32_t(samples.size()));
        guard_audio = false;
        CHECK(audio_allocations == 0);
        CHECK(r.osc_output_dropped() == 476);
        OscOutputEvent event;
        unsigned triggers = 0, values = 0;
        while (r.poll_osc_output(event, true))
            ++triggers;
        while (r.poll_osc_output(event, false))
            ++values;
        CHECK(triggers == 1024 && values == 15);
    });
    test("OSC output configuration rejects invalid destinations and voice-local sinks", [] {
        Engine e;
        for (const auto& data : std::vector<Json>{{{"port", 0}},
                                                  {{"port", 1.5}},
                                                  {{"host", "example.org"}},
                                                  {{"host", "256.0.0.1"}},
                                                  {{"host", "127.0.0.1.2"}},
                                                  {{"host", "127.00.0.1"}},
                                                  {{"address", "/bad/*"}},
                                                  {{"address", "/bad//path"}},
                                                  {{"address", "value"}},
                                                  {{"mode", "bad"}},
                                                  {{"format", "string"}},
                                                  {{"enabled", 1}},
                                                  {{"rate", 0}},
                                                  {{"rate", 241}}}) {
            call(e, "transaction",
                 {{"operations", Json::array({node("send", "osc.output", Json::object(), "root", data)})}},
                 "test", false);
            CHECK(!e.document().nodes.contains("send"));
        }
        call(e, "transaction",
             {{"operations", Json::array({node("instrument", "instrument"),
                                          node("send", "osc.output", Json::object(), "instrument")})}},
             "test", false);
        call(e, "transaction",
             {{"operations", Json::array({node("send", "osc.output", {{"trigger", {0, 0}}})})}}, "test",
             false);
        auto d = document(Json::array({node("group", "group"), node("send", "osc.output", Json::object(),
                                                                    "group", {{"enabled", true}})}));
        CHECK(compile(d).osc_outputs.size() == 1);
    });
}
} // namespace
