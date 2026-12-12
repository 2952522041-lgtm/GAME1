#include <windows.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Media.SpeechSynthesis.h>
#include <winrt/Windows.Storage.Streams.h>
#include <objbase.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <cstdint>
#include <cstring>
#include <vector>

using namespace winrt;
using namespace Windows::Media::SpeechSynthesis;
using namespace Windows::Storage::Streams;

namespace {
    uint16_t u16(const uint8_t* p) { return p[0] | (uint16_t(p[1]) << 8); }
    uint32_t u32(const uint8_t* p) { return u16(p) | (uint32_t(u16(p + 2)) << 16); }

    HRESULT unpack(const std::vector<uint8_t>& wav, int16_t** pcm, int* count, int* rate) {
        if (wav.size() < 12 || memcmp(wav.data(), "RIFF", 4) || memcmp(wav.data() + 8, "WAVE", 4))
            return E_FAIL;
        const uint8_t* samples = nullptr;
        uint32_t length = 0, frequency = 0;
        for (size_t cursor = 12; cursor + 8 <= wav.size();) {
            const auto header = wav.data() + cursor;
            const uint32_t size = u32(header + 4);
            cursor += 8;
            if (size > wav.size() - cursor) return E_FAIL;
            const auto data = wav.data() + cursor;
            if (!memcmp(header, "fmt ", 4) && size >= 16) {
                if (u16(data) != 1 || u16(data + 2) != 1 || u16(data + 14) != 16) return E_FAIL;
                frequency = u32(data + 4);
            } else if (!memcmp(header, "data", 4)) {
                samples = data;
                length = size;
            }
            cursor += size + (size & 1u);
        }
        if (!samples || length == 0 || length % 2 || frequency < 8000 || frequency > 96000)
            return E_FAIL;
        auto memory = static_cast<int16_t*>(CoTaskMemAlloc(length));
        if (!memory) return E_OUTOFMEMORY;
        memcpy(memory, samples, length);
        *pcm = memory;
        *count = static_cast<int>(length / 2);
        *rate = static_cast<int>(frequency);
        return S_OK;
    }

    struct Apartment {
        Apartment() { init_apartment(apartment_type::multi_threaded); }
        ~Apartment() { uninit_apartment(); }
    };
}

// Call on a worker thread. The caller releases the mono PCM buffer with CoTaskMemFree.
extern "C" __declspec(dllexport) HRESULT __cdecl SynthesizeOpeningLine(
    const wchar_t* text, int male, int16_t** pcm, int* count, int* rate) noexcept {
    if (!text || !*text || !pcm || !count || !rate) return E_INVALIDARG;
    *pcm = nullptr;
    *count = *rate = 0;
    try {
        Apartment apartment;
        SpeechSynthesizer speech;
        VoiceInformation selected{nullptr};
        int score = 0;
        const wchar_t* preferred = male ? L"Kangkang" : L"Huihui";
        for (auto voice : SpeechSynthesizer::AllVoices()) {
            auto language = voice.Language();
            if (_wcsnicmp(language.c_str(), L"zh-", 3) != 0) continue;
            int rank = _wcsicmp(language.c_str(), L"zh-CN") == 0 ? 4 : 1;
            if (voice.Gender() == (male ? VoiceGender::Male : VoiceGender::Female)) rank += 2;
            if (wcsstr(voice.DisplayName().c_str(), preferred)) rank += 8;
            if (rank > score) { selected = voice; score = rank; }
        }
        if (!selected) return HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
        speech.Voice(selected);
        auto stream = speech.SynthesizeTextToStreamAsync(text).get();
        const auto length = stream.Size();
        if (!length || length > 16 * 1024 * 1024) return E_FAIL;
        DataReader reader(stream.GetInputStreamAt(0));
        if (reader.LoadAsync(static_cast<uint32_t>(length)).get() != length) return E_FAIL;
        std::vector<uint8_t> wav(static_cast<size_t>(length));
        reader.ReadBytes(wav);
        return unpack(wav, pcm, count, rate);
    } catch (...) {
        return to_hresult();
    }
}
