"""Audio conversion between telephony (G.711 mu-law, 8 kHz) and Gemini Live
(PCM16 16 kHz in, 24 kHz out). Resampler state is kept between chunks; resampling
each chunk on its own causes audible clicks."""
import math
import warnings

with warnings.catch_warnings():
    warnings.simplefilter("ignore", DeprecationWarning)
    import audioop  # stdlib until Python 3.13; pin 3.12 or add audioop-lts


class TwilioCodec:
    def __init__(self):
        self._in_state = None
        self._out_state = None
        self._out_carry = b""

    def to_gemini(self, mulaw: bytes) -> bytes:
        pcm8 = audioop.ulaw2lin(mulaw, 2)
        pcm16, self._in_state = audioop.ratecv(pcm8, 2, 1, 8000, 16000, self._in_state)
        return pcm16

    def to_twilio(self, pcm24: bytes) -> bytes:
        data = self._out_carry + pcm24
        if len(data) % 2:
            self._out_carry, data = data[-1:], data[:-1]
        else:
            self._out_carry = b""
        pcm8, self._out_state = audioop.ratecv(data, 2, 1, 24000, 8000, self._out_state)
        return audioop.lin2ulaw(pcm8, 2)

    def reset_output(self):
        self._out_state = None
        self._out_carry = b""


def level(pcm: bytes) -> float:
    """Perceptual loudness 0..1 of a PCM16 chunk."""
    if len(pcm) < 2:
        return 0.0
    rms = audioop.rms(pcm[: len(pcm) - len(pcm) % 2], 2)
    if rms <= 0:
        return 0.0
    db = 20 * math.log10(rms / 32768)
    return max(0.0, min(1.0, (db + 60) / 60))
