"""Run the real Client with FakeTransport; deny sockets and inject cleanup faults."""
import json
import runpy
import sys
from pathlib import Path


def deny_network(event, args):
    if event in ('socket.connect', 'socket.getaddrinfo'):
        raise AssertionError('Network forbidden')


sys.addaudithook(deny_network)
from claude_runner.client import FakeTransport
import claude_runner.transport_anthropic as provider

input_path, out, response_path, marker, mode = sys.argv[1:]
answer = json.loads(Path(response_path).read_text(encoding='utf-8'))


class ClosingFake(FakeTransport):
    def close(self):
        Path(marker).write_text('closed', encoding='utf-8')
        if mode != 'write-failure':
            raise RuntimeError('controlled close failure')


# Formal branch uses only a FakeTransport, with the real Client's one-attempt counter.
from claude_runner.client import Response
provider.AnthropicTransport = lambda *a, **k: ClosingFake([Response(
    text=json.dumps(answer, ensure_ascii=False), model='claude-sonnet-5-5', usage={})])
original_open = Path.open


def guarded_open(self, *args, **kwargs):
    if mode == 'write-failure' and self.name == 'describe-summary.json':
        raise OSError('controlled summary write failure')
    return original_open(self, *args, **kwargs)


Path.open = guarded_open
sys.argv = ['pipeline/ai-describe/describe.py', '--input', input_path, '--out', out, '--transport', 'anthropic']
runpy.run_path('pipeline/ai-describe/describe.py', run_name='__main__')
