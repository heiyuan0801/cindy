#include <jni.h>
#include <cstring>
#include "../ios/OurTinyAsr.h"

extern "C" JNIEXPORT jlong JNICALL
Java_dev_openmo_tinyasr_LocalSpeechEngine_createEngine(JNIEnv *env, jobject, jstring model, jstring vad, jstring language) {
    const char *m = env->GetStringUTFChars(model, nullptr);
    const char *v = env->GetStringUTFChars(vad, nullptr);
    const char *l = env->GetStringUTFChars(language, nullptr);
    auto *handle = m && v && l ? om_asr_open(m, v, l) : nullptr;
    if (m) env->ReleaseStringUTFChars(model, m);
    if (v) env->ReleaseStringUTFChars(vad, v);
    if (l) env->ReleaseStringUTFChars(language, l);
    return reinterpret_cast<jlong>(handle);
}

extern "C" JNIEXPORT jbyteArray JNICALL
Java_dev_openmo_tinyasr_LocalSpeechEngine_feedEngine(JNIEnv *env, jobject, jlong handle, jbyteArray pcm) {
    auto *engine = reinterpret_cast<void *>(handle);
    const auto size = env->GetArrayLength(pcm);
    const char *result;
    if (size == 0) {
        result = om_asr_finish(engine);
    } else {
        auto *bytes = env->GetByteArrayElements(pcm, nullptr);
        if (!bytes) return nullptr;
        result = om_asr_feed(engine, reinterpret_cast<uint8_t *>(bytes), size);
        env->ReleaseByteArrayElements(pcm, bytes, JNI_ABORT);
    }
    if (!result) return nullptr;
    const auto length = static_cast<jsize>(std::strlen(result));
    auto out = env->NewByteArray(length);
    if (out) env->SetByteArrayRegion(out, 0, length, reinterpret_cast<const jbyte *>(result));
    return out;
}

extern "C" JNIEXPORT void JNICALL
Java_dev_openmo_tinyasr_LocalSpeechEngine_freeEngine(JNIEnv *, jobject, jlong handle) {
    om_asr_close(reinterpret_cast<void *>(handle));
}
