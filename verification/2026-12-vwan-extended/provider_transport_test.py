import unittest
from unittest.mock import Mock

from provider_transport import SafeFailure, ensure_command_capacity


class CommandCapacityTests(unittest.TestCase):
    def test_only_completed_owned_cleared_commands_are_reclaimed_and_receipts_retained(self):
        for count in (24, 25):
            with self.subTest(count=count):
                identities = ["/owned/vm/runCommands/" + str(i) for i in range(count)]
                ledger = {
                    "resources": [{"id": identity, "kind": "managed-command"} for identity in identities[:2]],
                    "providerOperations": [{"commandId": identity, "protectedReplacementPut": "succeeded",
                                            "privateReceipt": {"status": "retained"}}
                                           for identity in identities[:2]],
                }
                arm = Mock()
                arm.get.side_effect = [
                    {"value": [{"id": identity} for identity in identities]},
                    *[item for _ in range(count - 23) for item in (
                        {"tags": {"run_id": "owned"}, "properties": {
                            "source": {"script": "true"}, "protectedParameters": [], "parameters": []}},
                        None)],
                ]
                ensure_command_capacity(arm=arm, vm_id="/owned/vm", ledger=ledger,
                                        tags={"run_id": "owned"}, save=Mock())
                deleted = [call.args[1] for call in arm.operation.call_args_list]
                self.assertEqual(deleted, identities[:count - 23])
                self.assertTrue(all(item["privateReceipt"] == {"status": "retained"}
                                    for item in ledger["providerOperations"]))

    def test_unknown_or_uncleared_command_inventory_is_preserved(self):
        arm = Mock()
        arm.get.return_value = {"value": [{"id": str(i)} for i in range(25)]}
        ledger = {"resources": [{"id": "0", "kind": "managed-command"}],
                  "providerOperations": [{"commandId": "0", "privateReceipt": {}}]}
        with self.assertRaisesRegex(SafeFailure, "preserve unknown or uncleared"):
            ensure_command_capacity(arm=arm, vm_id="/owned/vm", ledger=ledger, tags={}, save=Mock())
        arm.operation.assert_not_called()

    def test_changed_command_source_or_tags_cannot_be_deleted(self):
        for command in (
            {"tags": {"run_id": "other"}, "properties": {"source": {"script": "true"}}},
            {"tags": {"run_id": "owned"}, "properties": {"source": {"script": "not-cleared"}}},
        ):
            with self.subTest(command=command):
                arm = Mock()
                arm.get.side_effect = [
                    {"value": [{"id": str(i)} for i in range(24)]}, command]
                ledger = {"resources": [{"id": "0", "kind": "managed-command"}],
                          "providerOperations": [{"commandId": "0", "protectedReplacementPut": "succeeded",
                                                  "privateReceipt": {}}]}
                with self.assertRaisesRegex(SafeFailure, "changed"):
                    ensure_command_capacity(arm=arm, vm_id="/owned/vm", ledger=ledger,
                                            tags={"run_id": "owned"}, save=Mock())
                arm.operation.assert_not_called()

    def test_a_submitted_delete_does_not_count_as_recovered_capacity(self):
        arm = Mock()
        command = {"tags": {"run_id": "owned"},
                   "properties": {"source": {"script": "true"}}}
        arm.get.side_effect = [
            {"value": [{"id": str(i)} for i in range(24)]}, command, command]
        ledger = {"resources": [{"id": "0", "kind": "managed-command"}],
                  "providerOperations": [{"commandId": "0", "protectedReplacementPut": "succeeded",
                                          "privateReceipt": {}}]}
        with self.assertRaisesRegex(SafeFailure, "absence not verified"):
            ensure_command_capacity(arm=arm, vm_id="/owned/vm", ledger=ledger,
                                    tags={"run_id": "owned"}, save=Mock())
        self.assertNotIn("commandResourceDeletedAt", ledger["providerOperations"][0])


if __name__ == "__main__":
    unittest.main()
