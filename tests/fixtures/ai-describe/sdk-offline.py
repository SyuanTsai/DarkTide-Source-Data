"""Exercise describe's real Client and SDK serialization without socket access."""
import copy
import json
import runpy
import sys
from pathlib import Path


def deny_network(event, args):
    if event in ('socket.connect', 'socket.getaddrinfo'):
        raise AssertionError('External network is forbidden in this fixture')


sys.addaudithook(deny_network)
import anthropic
import httpx2
from claude_runner.client import Client

assert anthropic.__version__ == '2.14.0', 'Install the fixed Skill requirements.lock'
input_path, out, answer_path, capture_path = sys.argv[1:]
answer = json.loads(Path(answer_path).read_text(encoding='utf-8'))
evidence = dict(offline=True, requests=0, clientCalls=0, closed=False)
strict = None
original_call = Client.call


def observe_call(self, role, system, user, schema, unit_ids):
    global strict
    strict = copy.deepcopy(schema)
    evidence['strictSchema'] = strict
    evidence['clientCalls'] += 1
    assert self.backoff == ()
    try:
        return original_call(self, role, system, user, schema, unit_ids)
    finally:
        assert schema == strict, 'The local validation schema was mutated'


Client.call = observe_call


def handle(request):
    evidence['requests'] += 1
    body = json.loads(request.content)
    evidence['system'] = body['system']
    evidence['wireSchema'] = body['output_config']['format']['schema']
    evidence['requestSettings'] = dict(model=body['model'], maxTokens=body['max_tokens'],
                                       effort=body['output_config']['effort'])
    return httpx2.Response(200, json=dict(id='msg_offline', type='message', role='assistant',
        model=body['model'], content=[dict(type='text', text=json.dumps(answer, ensure_ascii=False))],
        stop_reason='end_turn', stop_sequence=None, usage=dict(input_tokens=11, output_tokens=17)))


http = httpx2.Client(transport=httpx2.MockTransport(handle))
original_anthropic = anthropic.Anthropic


def offline_client(**kwargs):
    assert kwargs['max_retries'] == 0
    assert kwargs['timeout'] == 300
    return original_anthropic(**kwargs, http_client=http)


anthropic.Anthropic = offline_client
sys.argv = ['pipeline/ai-describe/describe.py', '--input', input_path, '--out', out,
            '--transport', 'anthropic']
try:
    runpy.run_path('pipeline/ai-describe/describe.py', run_name='__main__')
finally:
    evidence['closed'] = http.is_closed
    Path(capture_path).write_text(json.dumps(evidence, ensure_ascii=False), encoding='utf-8')
