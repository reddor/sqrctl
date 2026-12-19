#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
// All control functions belong to a single host control thread. Returned strings/blobs
// remain valid until the next call on their handle. Stop processing before destruction.
void* sqr_create(float sample_rate, int render, int follower);
void sqr_destroy(void* engine);
// Decode one WAV on the control thread. Returns JSON {id,rate,channels,frames,bytes,pointer}
// or {error}. Read-only interleaved float PCM lives until finish or the next decode.
// Finish with keep=1 after external upload to register the descriptor (or PCM for a local renderer).
const char* sqr_sample_decode(void* engine, const uint8_t* wav, uint32_t bytes);
int sqr_sample_finish(void* engine, int keep);
int sqr_sample_release(void* engine, const char* id);
// WASM linear-memory break (includes stack, static data and reusable heap blocks).
uint32_t sqr_heap_break(void);
int sqr_submit(void* engine, const char* session, const char* json);
const char* sqr_poll(void* engine, const char* session);
int sqr_connect_upstream(void* engine);
int sqr_disconnect_upstream(void* engine);
const char* sqr_poll_upstream(void* engine);
int sqr_receive_upstream(void* engine, const char* json);
int sqr_disconnect_session(void* engine, const char* session);
void sqr_process(void* engine, float* planar_output, uint32_t channels, uint32_t frames);
void sqr_process_io(void* engine, const float* planar_input, uint32_t input_channels, float* planar_output,
                    uint32_t output_channels, uint32_t frames);
const uint8_t* sqr_export_plan(void* engine);
uint32_t sqr_plan_size(void* engine);
// Private external renderer only. {revision,operations} -> {pointer,bytes} or {error}.
// Empty operations compile the current sound. Pass null to free the scratch plan.
const char* sqr_preview_plan(void* engine, const char* json);
void* sqr_render_create(int external_midi_output);
void sqr_render_destroy(void* renderer);
// Suspended external renderer only. Fill the returned interleaved PCM buffer
// before finish. Its pointer expires on finish, including on hash mismatch.
float* sqr_render_sample_reserve(void* renderer, const char* id, uint32_t rate, uint32_t channels, uint32_t frames);
int sqr_render_sample_finish(void* renderer, int keep);
int sqr_render_sample_release(void* renderer, const char* id);
// Non-real-time: decode and prepare only before playback or while the host is suspended.
int sqr_render_install(void* renderer, const uint8_t* plan, uint32_t bytes);
const uint8_t* sqr_export_sequences(void* engine);
uint32_t sqr_sequences_size(void* engine);
int sqr_render_sequences(void* renderer, const uint8_t* bytes, uint32_t count, uint64_t barrier);
void sqr_render_process(void* renderer, float* planar_output, uint32_t channels, uint32_t frames);
void sqr_render_process_io(void* renderer, const float* planar_input, uint32_t input_channels,
                           float* planar_output, uint32_t output_channels, uint32_t frames);
int sqr_render_event(void* renderer, uint32_t kind, uint64_t frame, uint64_t source, uint64_t key,
                     float value, uint32_t data, uint64_t revision, uint64_t barrier, uint64_t origin);
void sqr_render_collect(void* renderer);
// Control-thread status for external renderers (frame, activeRevision, droppedEvents).
const char* sqr_render_status(void* renderer);
// Control-thread monitoring. JSON request: {edges: [connection IDs], scope: ID}.
const char* sqr_render_monitor(void* renderer, const char* session, const char* json);
// Bounded, allocation-free renderer output: five uint32 words per message
// (source low/high, frame low/high, packed MIDI). Poll on one consumer thread.
uint32_t sqr_render_midi_output(void* renderer, uint32_t* records, uint32_t capacity);
int sqr_render_midi_panic(void* renderer);
// Control-thread delivery to the current endpoint owner. Stale sources are ignored.
void sqr_receive_midi_output(void* engine, uint64_t source, uint64_t frame, uint32_t data, int panic);
// Applied sequencing events: 56 bytes per record, fixed little-endian words.
uint32_t sqr_render_performance(void* renderer, uint8_t* records, uint32_t capacity);
int sqr_render_performance_overflow(void* renderer);
void sqr_receive_performance(void* engine, const uint8_t* records, uint32_t count, int overflow);
#ifdef __cplusplus
}
#endif
