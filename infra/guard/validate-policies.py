#!/usr/bin/env python3
"""Run IAM Access Analyzer validate-policy over every IAM policy in a synthesized cloud assembly.

usage: validate-policies.py <cdk.out-dir>      (needs AWS credentials, eu-north-1)

CloudFormation intrinsics are flattened to placeholders so the documents parse. ERROR and
SECURITY_WARNING findings fail the run; WARNING and SUGGESTION findings are printed only.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

PSEUDO = {"AWS::Partition": "aws", "AWS::Region": "eu-north-1", "AWS::AccountId": "111122223333", "AWS::URLSuffix": "amazonaws.com"}
GATING = {"ERROR", "SECURITY_WARNING"}
PLACEHOLDER = "placeholder"
STAND_IN = {"Resource": "arn:aws:s3:::placeholder", "NotResource": "arn:aws:s3:::placeholder", "AWS": "arn:aws:iam::111122223333:role/placeholder"}


def flat(v, key=None):
    if isinstance(v, dict):
        if len(v) == 1:
            name, arg = next(iter(v.items()))
            if name == "Fn::Join":
                return flat(arg[0].join(str(flat(x)) for x in arg[1]), key)
            if name == "Ref":
                return flat(PSEUDO.get(arg, PLACEHOLDER), key)
            if name.startswith("Fn::"):
                return flat(PLACEHOLDER, key)
        return {k: flat(x, k) for k, x in v.items()}
    if isinstance(v, list):
        return [flat(x, key) for x in v]
    if v == PLACEHOLDER and key in STAND_IN:
        return STAND_IN[key]
    return v


def documents(template):
    for rid, res in template.get("Resources", {}).items():
        props = res.get("Properties", {})
        t = res.get("Type")
        if t in ("AWS::IAM::Policy", "AWS::IAM::ManagedPolicy") and "PolicyDocument" in props:
            yield rid, "IDENTITY_POLICY", None, props["PolicyDocument"]
        elif t == "AWS::IAM::Role":
            for i, p in enumerate(props.get("Policies", [])):
                yield f"{rid}.Policies[{i}]", "IDENTITY_POLICY", None, p["PolicyDocument"]
            if "AssumeRolePolicyDocument" in props:
                yield f"{rid}.AssumeRolePolicyDocument", "RESOURCE_POLICY", "AWS::IAM::AssumeRolePolicyDocument", props["AssumeRolePolicyDocument"]
        elif t in ("AWS::S3::BucketPolicy", "AWS::SQS::QueuePolicy", "AWS::SNS::TopicPolicy") and "PolicyDocument" in props:
            yield rid, "RESOURCE_POLICY", None, props["PolicyDocument"]
        elif t == "AWS::KMS::Key" and "KeyPolicy" in props:
            yield rid, "RESOURCE_POLICY", None, props["KeyPolicy"]


def validate(doc, policy_type, resource_type):
    with tempfile.NamedTemporaryFile("w", suffix=".json") as f:
        json.dump(flat(doc), f)
        f.flush()
        cmd = ["aws", "accessanalyzer", "validate-policy", "--region", "eu-north-1", "--policy-type", policy_type,
               "--policy-document", f"file://{f.name}", "--output", "json"]
        if resource_type:
            cmd += ["--validate-policy-resource-type", resource_type]
        out = subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    return json.loads(out)["findings"]


def main():
    root = Path(sys.argv[1])
    failed = checked = 0
    for path in sorted(root.rglob("*.template.json")):
        for name, ptype, rtype, doc in documents(json.loads(path.read_text())):
            checked += 1
            for f in validate(doc, ptype, rtype):
                print(f"{f['findingType']:<17} {path.name}:{name} {f['issueCode']}: {f['findingDetails']}")
                failed += f["findingType"] in GATING
    print(f"validate-policy: {checked} policy document(s) checked, {failed} blocking finding(s)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
