import unittest

from vpn_speaker_guest import configuration


class SpeakerConfigurationTests(unittest.TestCase):
    def operation(self):
        return {"localPublicIp": "192.0.2.1", "remotePublicIp": "192.0.2.2",
                "remoteBgpIp": "10.247.0.12", "remoteAsn": 65515, "psk": "a" * 40}

    def test_selectors_carry_only_bgp_not_provider_or_application_traffic(self):
        swan, bird = configuration(self.operation())
        self.assertIn("local_ts = 172.30.255.2/32", swan)
        self.assertIn("remote_ts = 10.247.0.12/32", swan)
        self.assertNotIn("0.0.0.0/0", swan)
        self.assertIn("route 172.30.100.0/24 blackhole;", bird)
        self.assertIn("route 172.30.102.0/24 blackhole;", bird)
        self.assertNotIn("172.30.101.0/24", bird)
        self.assertNotIn("172.30.199.0/24", bird)

    def test_psk_and_address_injection_rejected(self):
        for field, value in (("psk", 'x"\nmalicious'), ("remoteBgpIp", "10.0.0.1;exit"),
                             ("remoteAsn", "65515;exit")):
            with self.subTest(field=field):
                operation = self.operation()
                operation[field] = value
                with self.assertRaises(ValueError):
                    configuration(operation)


if __name__ == "__main__":
    unittest.main()
