"""Exercise enrollment changes without a microphone, model or household profiles."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "agent"))
import speaker_id


class SpeakerTests(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(speaker_id, "_DIR", self.directory))
        self.ann, self.lee = np.eye(192, dtype=np.float32)[:2]
        self.embed = self.enterContext(patch.object(speaker_id, "embed", return_value=self.ann))
        self.audio = np.ones(speaker_id.MIN_SAMPLES_16K, dtype=np.float32)

    def test_exact_removal_preserves_other_people_and_updates_live_gate(self):
        self.assertTrue(speaker_id.allows_ambient(self.audio))
        speaker_id.enroll("Ann", self.audio)
        self.assertTrue(speaker_id.allows_ambient(self.audio))  # add an adaptation
        self.embed.return_value = self.lee
        self.assertFalse(speaker_id.allows_ambient(self.audio))
        speaker_id.enroll("Ann  Lee", self.audio)
        self.assertEqual(speaker_id.delete("ann"), 2)
        self.assertEqual(speaker_id.enrolled_names(), ["ann__lee"])
        self.assertTrue(speaker_id.allows_ambient(self.audio))
        self.embed.return_value = self.ann
        self.assertFalse(speaker_id.allows_ambient(self.audio))

    def test_removal_during_encoding_cannot_restore_the_old_profile(self):
        speaker_id.enroll("Ann", self.audio)
        def remove_during_encoding(_):
            speaker_id.delete("ann")
            return self.ann

        self.embed.side_effect = remove_during_encoding
        self.assertFalse(speaker_id.allows_ambient(self.audio))
        self.assertEqual(speaker_id.enrolled_names(), [])

    def test_broken_sample_does_not_allow_everyone_or_block_removal(self):
        Path(self.directory, "ann__0.npy").write_bytes(b"")
        self.assertFalse(speaker_id.allows_ambient(self.audio))
        self.assertEqual(speaker_id.enrolled_names(), ["ann"])
        speaker_id.delete("ann")
        self.assertTrue(speaker_id.allows_ambient(self.audio))
