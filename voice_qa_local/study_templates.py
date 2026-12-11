"""Deterministic link-delay and cumulative ACK practice."""

import json
import re
import secrets
import unicodedata
from decimal import Decimal

from subnet_practice import LABELS as SUBNET_LABELS, grade_question, new_question

LABELS = {
    "subnet": SUBNET_LABELS,
    "delay": {"transmit": "发送时延（毫秒）", "propagate": "传播时延（毫秒）", "total": "总时延（毫秒）"},
    "ack": {"outOfOrder": "只收到后段时的 ACK", "afterGap": "补齐缺口后的 ACK"},
}
TITLES = {"subnet": "IPv4 子网", "delay": "链路时延", "ack": "累计 ACK"}
TOLERANCE = Decimal("0.05")


def generate_practice(kind, previous):
    if kind == "subnet":
        import ipaddress
        return new_question(ipaddress.IPv4Interface(previous) if previous else None)
    old = json.loads(previous) if previous else None
    while True:
        if kind == "delay":
            params = [secrets.choice([500, 800, 1000, 1500]), secrets.choice([1, 2, 4, 10]),
                      secrets.choice([100, 200, 400, 800, 1200])]
        else:
            params = [secrets.choice(range(1000, 10000, 100)),
                      secrets.choice([100, 200, 300, 400, 600]), secrets.choice([100, 150, 200, 250, 400])]
        if params != old:
            return json.dumps(params)


def describe_practice(kind, value):
    if kind == "subnet":
        return f"给定 {value}，求网络地址、广播地址和可用主机数。"
    x, y, z = json.loads(value)
    if kind == "delay":
        return (f"一个 {x} 字节分组经一条 {y} Mb/s、长 {z} 千米的链路发送。"
                "信号传播速率为 200,000 千米/秒，忽略排队和处理。求发送、传播和总时延，"
                "单位毫秒，答案允许 0.05 毫秒误差。")
    return (f"接收方下一期待的字节序号是 {x}。前段从该序号开始，长度 {y} 字节；"
            f"后段紧接前段，长度 {z} 字节。前段延迟，后段先到并被缓存。"
            "假设每次收到数据后立即发 ACK。请分别给出只收到后段时和前段后来到达时的确认号。")


def grade_practice(kind, value, answers):
    if kind == "subnet":
        return grade_question(value, answers)
    labels = LABELS[kind]
    if not isinstance(answers, dict) or set(answers) != set(labels):
        raise ValueError("请填写题目的全部答案。")
    x, y, z = json.loads(value)
    if kind == "delay":
        transmission = Decimal(x * 8) / Decimal(y * 1000)
        propagation = Decimal(z) / Decimal(200)
        expected = dict(zip(labels, (transmission, propagation, transmission + propagation)))
        hints = ("检查是否把字节换成了比特，并按链路速率计算。",
                 "用距离除以传播速率，再把结果换成毫秒。", "把发送时延和传播时延相加。")
        explanation = "发送时延 = 分组比特数 ÷ 链路速率。传播时延 = 距离 ÷ 传播速率。总时延为两者之和。"
    else:
        expected = dict(zip(labels, (Decimal(x), Decimal(x + y + z))))
        hints = ("后段先到时仍有缺口，累计 ACK 指向下一期待字节。",
                 "缺口补齐后，同时确认缓存中的连续后段。")
        explanation = "累计 ACK 表示下一期待的字节序号。前段到达前确认号不前进；两段连续后增加两段的字节数。"
    checks = {}
    for (field, label), hint in zip(labels.items(), hints):
        raw = answers[field]
        if not isinstance(raw, str) or len(raw) > 32:
            raise ValueError(f"请填写有效的{label}。")
        cleaned = unicodedata.normalize("NFKC", raw).strip()
        if kind == "delay":
            cleaned = re.sub(r"\s*(?:ms|毫秒)$", "", cleaned, flags=re.I)
        pattern = r"\d{1,10}(?:\.\d{1,8})?" if kind == "delay" else r"\d{1,10}"
        if not re.fullmatch(pattern, cleaned, flags=re.ASCII):
            raise ValueError(f"请填写有效的{label}。")
        user = Decimal(cleaned)
        correct = abs(user - expected[field]) <= TOLERANCE if kind == "delay" else user == expected[field]
        checks[field] = {"submitted": format(user, "f"), "expected": format(expected[field], "f"),
                         "correct": correct, "hint": "" if correct else hint}
    return {"correct": all(check["correct"] for check in checks.values()), "checks": checks, "explanation": explanation}
