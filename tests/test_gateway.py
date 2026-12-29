import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from src.llm import Gateway, GatewayError, comment_text, complete, text_of


class GatewayTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {"AI_GATEWAY_API_KEY": "synthetic-test-key"}, clear=True)
        env.start()
        self.addCleanup(env.stop)

    def test_no_credentials_or_invalid_config(self):
        with patch.dict(os.environ, {"AI_GATEWAY_BASE_URL": "https://example.org"}):
            with self.assertRaises(GatewayError):
                Gateway()
        del os.environ["AI_GATEWAY_API_KEY"]
        os.environ["ANTHROPIC_API_KEY"] = "synthetic"
        with self.assertRaises(GatewayError):
            Gateway()
        with self.assertRaises(GatewayError):
            complete(object(), "synthetic")

    def test_serialized_gateway_request(self):
        c = SimpleNamespace(author="Jane Smith", text="Smith, Jane says yes. jane@example.org 212-555-0123")
        def receive(request):
            self.assertEqual(str(request.url), "https://ai-gateway.vercel.sh/v1/messages")
            data = json.loads(request.content)
            self.assertEqual(data["providerOptions"]["gateway"], {
                "zeroDataRetention": True, "disallowPromptTraining": True,
            })
            self.assertNotIn("fallbacks", data)
            self.assertNotRegex(str(data), r"Smith|example.org|555-0123")
            return httpx.Response(200, json={
                "id":"msg_test", "type":"message", "role":"assistant", "model": data["model"],
                "content":[{"type":"text","text":"ok"}], "stop_reason":"end_turn",
                "usage":{"input_tokens":1,"output_tokens":1},
            })
        with patch.object(httpx.HTTPTransport, "handle_request", side_effect=receive) as send:
            self.assertEqual(text_of(complete(Gateway(), comment_text(c))), "ok")
            self.assertEqual(send.call_count, 1)

    def test_route_error_and_redirect_never_retry_or_leak(self):
        for status in [400, 401, 307, 503]:
            with patch.object(httpx.HTTPTransport, "handle_request", return_value=httpx.Response(
                    status, headers={"Location": "https://example.org"},
                    json={"error":"No eligible provider, private text"})) as send:
                with self.assertRaises(GatewayError) as error:
                    complete(Gateway(), "private text")
                self.assertNotIn("private", str(error.exception))
                self.assertEqual(send.call_count, 1)

    def test_report_redaction_before_sampling(self):
        from src.jobs.generate_report import build_prompt, detect_form_letters
        row = SimpleNamespace(id="D-1", author="Jane Smith", state="CA", organization="Jane Smith",
                              text="I support this policy. Jane Smith, jane@example.org, 44 Town Road")
        prompt = build_prompt("D", "Proposal", "EPA", 1, detect_form_letters([row]), [row])
        self.assertIn("I support this policy", prompt)
        self.assertNotRegex(prompt, "Smith|example.org|44 Town Road")
