#pragma once
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
void *om_asr_open(const char *model, const char *vad, const char *language);
const char *om_asr_feed(void *handle, const uint8_t *pcm, size_t bytes);
const char *om_asr_finish(void *handle);
void om_asr_close(void *handle);
#ifdef __cplusplus
}
#endif
