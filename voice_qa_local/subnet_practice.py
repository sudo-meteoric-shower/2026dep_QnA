"""Generate and grade IPv4 subnet practice without calling a model."""

import ipaddress
import re
import secrets
import unicodedata

FIELDS = ("network", "broadcast", "hosts")
LABELS = {"network": "网络地址", "broadcast": "广播地址", "hosts": "可用主机数"}
_PREFIXES = tuple(range(23, 31))


def new_question(previous=None):
    prefixes = [p for p in _PREFIXES if previous is None or p != previous.network.prefixlen]
    prefix = secrets.choice(prefixes)
    third_octets = [i for i in range(1, 255) if previous is None or i != previous.ip.packed[2]]
    host = 1 + secrets.randbelow(2 ** (32 - prefix) - 2)
    base = ipaddress.IPv4Interface(f"10.{secrets.randbelow(256)}.{secrets.choice(third_octets)}.0/{prefix}")
    return f"{base.network.network_address + host}/{prefix}"


def grade_question(cidr, answers):
    if not isinstance(answers, dict) or set(answers) != set(FIELDS):
        raise ValueError("请填写网络地址、广播地址和可用主机数。")
    submitted = {}
    for field in FIELDS:
        value = answers[field]
        if not isinstance(value, str) or not 1 <= len(value.strip()) <= 32:
            raise ValueError(f"请填写有效的{LABELS[field]}。")
        value = unicodedata.normalize("NFKC", value).strip()
        try:
            if field == "hosts":
                if not re.fullmatch(r"[0-9]{1,10}", value):
                    raise ValueError()
                submitted[field] = str(int(value))
            else:
                submitted[field] = str(ipaddress.IPv4Address(value))
        except ValueError:
            raise ValueError(f"{LABELS[field]}格式不正确，请填写" +
                             ("整数。" if field == "hosts" else "点分十进制 IPv4 地址。")) from None
    interface = ipaddress.IPv4Interface(cidr)
    network = interface.network
    expected = {
        "network": str(network.network_address),
        "broadcast": str(network.broadcast_address),
        "hosts": str(network.num_addresses - 2),
    }
    hints = {
        "network": "网络地址把主机位全部置 0。",
        "broadcast": "广播地址把主机位全部置 1。",
        "hosts": "总地址数需要减去网络地址和广播地址。",
    }
    if submitted["network"] == expected["broadcast"] and submitted["broadcast"] == expected["network"]:
        hints["network"] = hints["broadcast"] = "这两个地址填反了。主机位全 0 是网络地址，全 1 是广播地址。"
    checks = {
        field: {"submitted": submitted[field], "expected": expected[field],
                "correct": submitted[field] == expected[field],
                "hint": "" if submitted[field] == expected[field] else hints[field]}
        for field in FIELDS
    }
    host_bits = 32 - network.prefixlen
    return {"correct": all(check["correct"] for check in checks.values()),
            "checks": checks,
            "explanation": f"/{network.prefixlen} 有 {host_bits} 个主机位。把主机位全置 0 得到网络地址，"
                           f"全置 1 得到广播地址。可用主机数为 2^{host_bits} − 2 = {expected['hosts']}。"}
