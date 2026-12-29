#!/usr/bin/env python
"""通过 WorkBuddy 桌面端已登录的本地 CLI 服务执行一次提示词。

桌面端启动后会运行一个已登录的 codebuddy --serve 子进程；本脚本读取它的
本地端口和 gateway 密码，用 ACP 协议创建/复用会话并执行提示词。
支持通过 --session-file 复用同一任务对话，通过 --followup-file 传入续聊提示词。
需要：WorkBuddy 桌面端正在运行并已登录；Python 环境装有 psutil、requests。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

import psutil
import requests


def find_host():
    """返回 (base_url, password)。优先找带 gateway 密码的 WorkBuddy CLI host 进程。"""
    env_base = os.environ.get('SOLUTION_STUDIO_WORKBUDDY_BASE', '').strip().rstrip('/')
    env_pw = os.environ.get('SOLUTION_STUDIO_WORKBUDDY_PASSWORD', '')
    if env_base and env_pw:
        return env_base, env_pw

    candidates = []
    for p in psutil.process_iter(['pid', 'name', 'cmdline']):
        try:
            cmd = ' '.join(p.info.get('cmdline') or [])
        except Exception:
            continue
        low = cmd.lower()
        if 'codebuddy' not in low or '--serve' not in low:
            continue
        try:
            env = p.environ()
        except Exception:
            continue
        password = env.get('CODEBUDDY_GATEWAY_PASSWORD', '')
        if not password:
            continue
        try:
            conns = p.net_connections(kind='tcp')
        except Exception:
            conns = []
        ports = []
        for c in conns:
            if c.status == 'LISTEN' and c.laddr and c.laddr.port not in ports:
                ports.append(c.laddr.port)
        score = 0
        if 'workbuddy' in (env.get('CODEBUDDY_CONFIG_DIR', '') + cmd).lower():
            score += 2
        if env.get('CODEBUDDY_HOST', '').lower() == 'workbuddy-desktop':
            score += 2
        candidates.append((score, p.pid, ports, password))
    candidates.sort(key=lambda x: -x[0])
    for _score, _pid, ports, password in candidates:
        for port in ports:
            base = f'http://127.0.0.1:{port}'
            try:
                req = urllib.request.Request(
                    base + '/api/v1/auth/status',
                    headers={'Authorization': 'Bearer ' + password},
                )
                with urllib.request.urlopen(req, timeout=3) as r:
                    data = json.loads(r.read().decode('utf-8', 'replace'))
                if data.get('authEnabled') and data.get('authenticated'):
                    return base, password
            except Exception:
                continue
    raise RuntimeError('没有找到正在运行的 WorkBuddy 桌面端，请先打开 WorkBuddy 并登录')


def arg_value(argv, name):
    for i, a in enumerate(argv):
        if a == name and i + 1 < len(argv):
            return argv[i + 1]
        if a.startswith(name + '='):
            return a.split('=', 1)[1]
    return ''


def read_session_file(path):
    if not path:
        return ''
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        return str(data.get('sessionId') or data.get('session_id') or '').strip()
    except Exception:
        return ''


def write_session_file(path, sid):
    if not path:
        return
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump({'sessionId': sid, 'updatedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}, f, ensure_ascii=False)
    os.replace(tmp, path)


def emit_session_meta(sid, mode):
    sys.stderr.write(json.dumps({'type': 'session', 'session_id': sid, 'mode': mode}, ensure_ascii=False) + '\n')
    sys.stderr.flush()


def is_session_error(msg):
    low = str(msg or '').lower()
    keys = ['session', '会话', 'not found', '不存在', 'invalid', 'expired', '失效', '未找到', 'unknown', 'closed']
    return any(k in low for k in keys)


class AcpClient:
    def __init__(self, base, password):
        self.base = base
        self.password = password
        c = requests.post(
            base + '/api/v1/acp/connect',
            headers={'Authorization': 'Bearer ' + password},
            json={},
            timeout=10,
        )
        c.raise_for_status()
        info = c.json()
        self.headers = {
            'Authorization': 'Bearer ' + password,
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'acp-connection-id': info['connectionId'],
        }
        if info.get('sessionToken'):
            self.headers['acp-session-token'] = info['sessionToken']
        self.next_id = 1

    def call(self, method, params, timeout=30, on_update=None):
        """发送一条 JSON-RPC 请求，读取 SSE 直到本请求的响应返回。"""
        mid = self.next_id
        self.next_id += 1
        msg = {'jsonrpc': '2.0', 'id': mid, 'method': method, 'params': params}
        with requests.post(self.base + '/api/v1/acp', headers=self.headers, json=msg, timeout=timeout, stream=True) as r:
            r.encoding = 'utf-8'
            r.raise_for_status()
            ctype = (r.headers.get('content-type') or '').lower()
            if 'text/event-stream' not in ctype:
                body = r.text.strip()
                try:
                    obj = json.loads(body)
                except Exception:
                    raise RuntimeError(f'WorkBuddy 返回异常：{body[:300]}')
                if obj.get('error'):
                    raise RuntimeError(obj['error'].get('message') or json.dumps(obj['error'], ensure_ascii=False))
                return obj.get('result') or {}
            for line in r.iter_lines(decode_unicode=True):
                if not line or not line.startswith('data:'):
                    continue
                raw = line[5:].strip()
                if not raw:
                    continue
                try:
                    obj = json.loads(raw)
                except Exception:
                    continue
                if obj.get('id') == mid:
                    if obj.get('error'):
                        err = obj['error']
                        raise RuntimeError(err.get('message') or json.dumps(err, ensure_ascii=False))
                    return obj.get('result') or {}
                if on_update:
                    on_update(obj)
        raise RuntimeError(f'WorkBuddy 连接提前结束（{method}）')


def prompt_session(acp, sid, text, timeout=(10, 560)):
    chunks = []

    def on_update(obj):
        params = obj.get('params') or {}
        upd = params.get('update') or {}
        if upd.get('sessionUpdate') == 'agent_message_chunk':
            content = upd.get('content') or {}
            if content.get('type') == 'text':
                chunks.append(content.get('text', ''))

    result = acp.call('session/prompt', {
        'sessionId': sid,
        'prompt': [{'type': 'text', 'text': text}],
    }, timeout=timeout, on_update=on_update)
    stop = result.get('stopReason')
    out = ''.join(chunks)
    if stop == 'error' or (not out and stop not in ('end_turn', 'max_tokens', 'max_turn_requests')):
        raise RuntimeError(f'WorkBuddy 未正常结束（{stop or "unknown"}）')
    if not out:
        raise RuntimeError('WorkBuddy 没有返回内容')
    return out


def apply_session_config(acp, sid, model):
    if model:
        try:
            acp.call('session/set_model', {'sessionId': sid, 'modelId': model}, timeout=15)
        except Exception as e:
            raise RuntimeError(f'WorkBuddy 切换模型「{model}」失败：{e}')
    # 允许模型在本机直接执行（只生成题解时通常不会调用工具），避免权限中断请求
    try:
        acp.call('session/set_mode', {'sessionId': sid, 'modeId': 'bypassPermissions'}, timeout=10)
    except Exception:
        pass


def main():
    prompt = sys.stdin.buffer.read().decode('utf-8', 'replace')
    if not prompt.strip():
        print('没有收到提示词', file=sys.stderr)
        return 2
    argv = sys.argv[1:]
    model = arg_value(argv, '--model').strip()
    session_file = arg_value(argv, '--session-file').strip()
    followup_file = arg_value(argv, '--followup-file').strip()
    followup_prompt = prompt
    if followup_file:
        try:
            with open(followup_file, 'r', encoding='utf-8') as f:
                text = f.read()
            if text.strip():
                followup_prompt = text
        except Exception:
            pass
    try:
        base, password = find_host()
    except Exception as e:
        print(str(e), file=sys.stderr)
        return 1

    try:
        acp = AcpClient(base, password)
        acp.call('initialize', {
            'protocolVersion': 1,
            'clientCapabilities': {},
            'clientInfo': {'name': 'solution-studio', 'version': '1.0'},
        }, timeout=10)

        existing_sid = read_session_file(session_file)
        if existing_sid:
            try:
                # 新连接上先尝试恢复会话；部分 ACP 实现不支持 session/load，失败不影响直接续聊
                try:
                    acp.call('session/load', {
                        'sessionId': existing_sid,
                        'cwd': os.getcwd(),
                        'mcpServers': [],
                    }, timeout=30)
                except Exception:
                    pass
                apply_session_config(acp, existing_sid, model)
                text = prompt_session(acp, existing_sid, followup_prompt)
                emit_session_meta(existing_sid, 'resumed')
                sys.stdout.buffer.write(text.encode('utf-8'))
                sys.stdout.buffer.flush()
                return 0
            except requests.exceptions.RequestException:
                raise
            except Exception as e:
                if not is_session_error(e):
                    raise
                # 会话已失效：回退到新建会话并使用完整提示词

        new_sess = acp.call('session/new', {
            'cwd': os.getcwd(),
            'mcpServers': [],
        }, timeout=30)
        sid = new_sess.get('sessionId')
        if not sid:
            raise RuntimeError('WorkBuddy 没有返回会话 ID')
        apply_session_config(acp, sid, model)
        text = prompt_session(acp, sid, prompt)
        write_session_file(session_file, sid)
        emit_session_meta(sid, 'created')
        sys.stdout.buffer.write(text.encode('utf-8'))
        sys.stdout.buffer.flush()
        return 0
    except requests.exceptions.RequestException as e:
        print('调用 WorkBuddy 本地服务失败：' + str(e), file=sys.stderr)
        return 1
    except urllib.error.HTTPError as e:
        detail = e.read().decode('utf-8', 'replace')[:300]
        print(f'调用 WorkBuddy 本地服务失败（HTTP {e.code}）：{detail}', file=sys.stderr)
        return 1
    except Exception as e:
        print(str(e), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())