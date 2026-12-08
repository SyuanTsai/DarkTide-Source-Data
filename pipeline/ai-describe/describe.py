"""SYP-365 description task through the shared runner; no translation adapter."""
import argparse
import json
import os
from dataclasses import replace
from pathlib import Path

SYSTEM = """產生繁體中文遊戲說明，依 glossary 用語及官方中文優先。
輸出 explanation 五節 effect、conditions、calculation、notes、extra 及 errata，可附 citations。
item.official 中英官方原文逐字保留，不潤飾或換標點；有 lockedEffect 時 effect 逐字沿用。
數字只能來自本次 item.values 與 source.valueSources，保留 citations 的 valueRefs 與 codeRefs。
previous 僅供對照，不能當作本次事實。在保留真實機制與來源數值的前提下，清楚改述至少一個非 effect 節。
不得將五節說明全部原樣回傳，也不得僅補空白、標點或無實質資訊的句子；其餘正確內容可保留。
不得回傳 name、official、values、source 或其他說明以外的欄位。只輸出 schema 要求的 JSON。
"""


def provider_schema(schema):
    """Copy an inlined task schema into the provider's supported subset.

    Local validation continues to enforce every original constraint. Property
    names are data: only actual schema nodes have their keywords transformed.
    """
    supported = {'type', 'required', 'additionalProperties', 'enum', 'const',
                 'description', 'title', 'pattern'}
    result, constraints = {}, {}
    for key, value in schema.items():
        if key == 'properties':
            result[key] = {name: provider_schema(child) for name, child in value.items()}
        elif key == 'items':
            result[key] = provider_schema(value)
        elif key == 'minItems' and value in (0, 1):
            result[key] = value
        elif key in supported:
            # These values contain no child schemas; copy lists as well.
            result[key] = json.loads(json.dumps(value))
        else:
            constraints[key] = value
    if constraints:
        result['description'] = (result.get('description', '') +
            '\nMust also satisfy these locally validated constraints: ' +
            json.dumps(constraints, ensure_ascii=False, separators=(',', ':'))).strip()
    return result


class ProviderSchemaTransport:
    """Adapt only the wire request, preserving the Client's strict schema."""

    def __init__(self, transport):
        self.transport = transport

    def send(self, request):
        return self.transport.send(replace(request, schema=provider_schema(request.schema)))

    def close(self):
        self.transport.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--transport', choices=['fake', 'anthropic'], default='fake')
    parser.add_argument('--fake-response')
    parser.add_argument('--model', default='claude-sonnet-5-5')
    parser.add_argument('--max-tokens', type=int, default=8192)
    parser.add_argument('--timeout', type=int, default=300)
    args = parser.parse_args()
    out = Path(args.out)
    # Refuse artifacts; never remove or overwrite a previous response.
    if out.exists() and any(out.iterdir()):
        print('output_exists', file=__import__('sys').stderr)
        return 2
    out.mkdir(parents=True, exist_ok=True)
    summary = dict(status='failed', code='configuration', apiCalls=0, simulatedRequests=0,
                   retries=0, inputTokens=0, outputTokens=0, verifyResult='not-run', model=args.model)
    transport = None
    usage = None
    try:
        from jsonschema import Draft202012Validator
        from referencing import Registry, Resource
        from referencing.jsonschema import DRAFT202012
        from claude_runner.client import Client, FakeTransport, Response, ApiError
        from claude_runner.budget import Usage
        schema_dir = Path(__file__).resolve().parent.parent / 'schema'
        schemas = {p.name: json.loads(p.read_text(encoding='utf-8')) for p in schema_dir.glob('*.schema.json')}
        registry = Registry().with_resources((name, Resource.from_contents(schema, default_specification=DRAFT202012))
                                             for name, schema in schemas.items())
        def validate(name, value):
            Draft202012Validator(schemas[name], registry=registry).validate(value)
        data = json.loads(Path(args.input).read_text(encoding='utf-8-sig'))
        validate('ai-input.schema.json', data)
        if data['item']['id'] != data['id'] or not 1 <= args.max_tokens <= 8192 or args.timeout != 300:
            raise ValueError('invalid_input')
        output_schema = schemas['ai-output.schema.json']
        # Inline references for the provider schema, while validating the envelope against the original schema.
        def inline(value, base='ai-output.schema.json'):
            if isinstance(value, list):
                return [inline(v, base) for v in value]
            if not isinstance(value, dict):
                return value
            if '$ref' in value:
                file, _, pointer = value['$ref'].partition('#')
                file = file or base
                target = schemas[file]
                for key in pointer.strip('/').split('/') if pointer else []:
                    target = target[key.replace('~1', '/').replace('~0', '~')]
                return inline(target, file)
            return {k: inline(v, base) for k, v in value.items()}
        fields = {k: inline(output_schema['properties'][k]) for k in ['explanation', 'errata', 'citations']}
        fields['unitId'] = {'type': 'string'}
        schema = dict(type='object', additionalProperties=False, required=['items'], properties={
            'items': dict(type='array', minItems=1, maxItems=1, items=dict(type='object', additionalProperties=False,
                required=['unitId', 'explanation', 'errata'], properties=fields))})
        usage = Usage()
        if args.transport == 'fake':
            if not args.fake_response:
                raise ValueError('missing_fake_response')
            answer = json.loads(Path(args.fake_response).read_text(encoding='utf-8-sig'))
            response = ApiError(answer['apiError']) if 'apiError' in answer else Response(
                text=json.dumps(answer, ensure_ascii=False), model=args.model, stop_reason='end_turn',
                usage={'input_tokens': 0, 'output_tokens': 0})
            transport = FakeTransport([response])
        else:
            if os.environ.get('GITHUB_ACTIONS') != 'true' or not os.environ.get('ANTHROPIC_API_KEY'):
                raise ValueError('actions_required')
            from claude_runner.transport_anthropic import AnthropicTransport
            transport = ProviderSchemaTransport(
                AnthropicTransport(os.environ['ANTHROPIC_API_KEY'], timeout=args.timeout))
        result = Client(transport, args.model, {'translator': 'medium'}, args.max_tokens, (), usage).call(
            'translator', SYSTEM, data, schema, [data['id']])
        item = result.items[data['id']]
        output = dict(schemaVersion='1.0.0', id=data['id'], inputHash=data['inputHash'],
                      **{k: item[k] for k in ['explanation', 'errata', 'citations'] if k in item})
        validate('ai-output.schema.json', output)
        # Exclusive creation prevents an old response being mistaken for this request.
        with (out / 'ai-output.json').open('x', encoding='utf-8') as f:
            json.dump(output, f, ensure_ascii=False)
        summary.update(status='passed', code=None)
    except Exception as error:
        safe = {'authentication', 'spend_limit', 'timeout', 'connection', 'overloaded', 'rate_limit',
                'server_error', 'api_request_failed', 'invalid_output', 'unit_id_mismatch', 'empty_response', 'max_tokens', 'refusal'}
        code = getattr(error, 'code', None)
        summary['code'] = code if code in safe else 'invalid_input_or_configuration'
    finally:
        if usage:
            counters = usage.data['translator']
            summary.update(inputTokens=counters['input_tokens'], outputTokens=counters['output_tokens'], retries=counters['retries'])
            summary['simulatedRequests' if args.transport == 'fake' else 'apiCalls'] = counters['requests']
        try:
            with (out / 'describe-summary.json').open('x', encoding='utf-8') as f:
                json.dump(summary, f)
        finally:
            # Preserve the counted attempt before cleanup, and close even if saving fails.
            if transport and hasattr(transport, 'close'):
                transport.close()
    return 0 if summary['status'] == 'passed' else 1


if __name__ == '__main__':
    raise SystemExit(main())
