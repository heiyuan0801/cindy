#include "OurTinyAsr.h"
#include "../dist/tinyasr.h"
#include <memory>
#include <vector>
#include <zlib.h>

namespace {
struct Recognition {
    tinyasr_models *model = nullptr;
    tinyasr_session *session = nullptr;
    ~Recognition() {
        if (session) tinyasr_session_free(session);
        if (model) tinyasr_free(model);
    }
};

std::vector<uint8_t> readPack(const char *path, size_t limit) {
    std::vector<uint8_t> output;
    std::unique_ptr<gzFile_s, decltype(&gzclose)> input(gzopen(path, "rb"), gzclose);
    if (!input) return {};
    output.reserve(limit);
    uint8_t chunk[32768];
    for (;;) {
        const int count = gzread(input.get(), chunk, sizeof(chunk));
        if (count < 0 || output.size() + count > limit) return {};
        if (count == 0) break;
        output.insert(output.end(), chunk, chunk + count);
    }
    if (!gzeof(input.get())) return {};
    return output;
}
}

void *om_asr_open(const char *model, const char *vad, const char *language) {
    try {
        auto state = std::make_unique<Recognition>();
        const auto asr = readPack(model, 64 * 1024 * 1024);
        const auto detection = readPack(vad, 4 * 1024 * 1024);
        if (asr.empty() || detection.empty()) return nullptr;
        state->model = tinyasr_load(asr.data(), asr.size(), detection.data(), detection.size(), nullptr, 0);
        if (!state->model) return nullptr;
        state->session = tinyasr_session_new(state->model, language, nullptr, 4, 0, nullptr, 0);
        return state->session ? state.release() : nullptr;
    } catch (...) {
        return nullptr;
    }
}

const char *om_asr_feed(void *handle, const uint8_t *pcm, size_t bytes) {
    if (!handle || !pcm || !bytes || bytes % 2 || bytes > 128000) return nullptr;
    try {
        std::vector<float> samples(bytes / 2);
        for (size_t i = 0; i < samples.size(); i++) {
            const auto sample = static_cast<int16_t>(pcm[2 * i] | (pcm[2 * i + 1] << 8));
            samples[i] = sample / 32768.0f;
        }
        return tinyasr_session_push(static_cast<Recognition *>(handle)->session, samples.data(), samples.size());
    } catch (...) {
        return nullptr;
    }
}

const char *om_asr_finish(void *handle) {
    return handle ? tinyasr_session_finish(static_cast<Recognition *>(handle)->session) : nullptr;
}

void om_asr_close(void *handle) {
    delete static_cast<Recognition *>(handle);
}
