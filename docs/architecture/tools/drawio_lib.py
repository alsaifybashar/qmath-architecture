"""Tiny helper library for generating multi-page draw.io files with AWS 4 icons.

Coordinates passed to Page methods are ABSOLUTE page coordinates; children of
containers are converted to parent-relative coordinates automatically.
"""
import xml.etree.ElementTree as ET

# key -> (style fragment, fill colour)  — AWS 2024 category colours
_RES = {
    # networking & content delivery (purple)
    "cloudfront": ("resIcon=mxgraph.aws4.cloudfront", "#8C4FFF"),
    "route53": ("resIcon=mxgraph.aws4.route_53", "#8C4FFF"),
    # app integration (pink)
    "apigw": ("resIcon=mxgraph.aws4.api_gateway", "#E7157B"),
    "eventbridge": ("resIcon=mxgraph.aws4.eventbridge", "#E7157B"),
    "sqs": ("resIcon=mxgraph.aws4.sqs", "#E7157B"),
    "sns": ("resIcon=mxgraph.aws4.sns", "#E7157B"),
    "stepfunctions": ("resIcon=mxgraph.aws4.step_functions", "#E7157B"),
    "scheduler": ("SHAPE=mxgraph.aws4.eventbridge_scheduler", "#E7157B"),
    # management & governance (pink)
    "cloudwatch": ("resIcon=mxgraph.aws4.cloudwatch_2", "#E7157B"),
    "cloudtrail": ("resIcon=mxgraph.aws4.cloudtrail", "#E7157B"),
    "organizations": ("resIcon=mxgraph.aws4.organizations", "#E7157B"),
    "cloudformation": ("resIcon=mxgraph.aws4.cloudformation", "#E7157B"),
    "ssm": ("resIcon=mxgraph.aws4.systems_manager", "#E7157B"),
    "appconfig": ("resIcon=mxgraph.aws4.systems_manager", "#E7157B"),
    "config": ("resIcon=mxgraph.aws4.config", "#E7157B"),
    # security, identity & compliance (red)
    "waf": ("resIcon=mxgraph.aws4.waf", "#DD344C"),
    "shield": ("resIcon=mxgraph.aws4.shield", "#DD344C"),
    "acm": ("resIcon=mxgraph.aws4.certificate_manager_3", "#DD344C"),
    "cognito": ("resIcon=mxgraph.aws4.cognito", "#DD344C"),
    "iam": ("resIcon=mxgraph.aws4.identity_and_access_management", "#DD344C"),
    "identitycenter": ("resIcon=mxgraph.aws4.single_sign_on", "#DD344C"),
    "kms": ("resIcon=mxgraph.aws4.key_management_service", "#DD344C"),
    "ram": ("resIcon=mxgraph.aws4.resource_access_manager", "#DD344C"),
    "secrets": ("resIcon=mxgraph.aws4.secrets_manager", "#DD344C"),
    "guardduty": ("resIcon=mxgraph.aws4.guardduty", "#DD344C"),
    "securityhub": ("resIcon=mxgraph.aws4.security_hub", "#DD344C"),
    "inspector": ("resIcon=mxgraph.aws4.inspector", "#DD344C"),
    "ses": ("resIcon=mxgraph.aws4.simple_email_service", "#DD344C"),
    # compute (orange)
    "lambda": ("resIcon=mxgraph.aws4.lambda", "#ED7100"),
    # database (magenta)
    "dynamodb": ("resIcon=mxgraph.aws4.dynamodb", "#C925D1"),
    "dsql": ("resIcon=mxgraph.aws4.aurora", "#C925D1"),
    # storage (green)
    "s3": ("resIcon=mxgraph.aws4.s3", "#7AA116"),
    "backup": ("resIcon=mxgraph.aws4.backup", "#7AA116"),
    # cost management (green)
    "budgets": ("resIcon=mxgraph.aws4.budgets_2", "#7AA116"),
    "costexplorer": ("resIcon=mxgraph.aws4.cost_explorer", "#7AA116"),
    # analytics (purple)
    "firehose": ("resIcon=mxgraph.aws4.kinesis_data_firehose", "#8C4FFF"),
    "athena": ("resIcon=mxgraph.aws4.athena", "#8C4FFF"),
    "glue": ("resIcon=mxgraph.aws4.glue", "#8C4FFF"),
    # ML (teal)
    "bedrock": ("resIcon=mxgraph.aws4.bedrock", "#01A88D"),
    # developer tools (magenta)
    "xray": ("resIcon=mxgraph.aws4.xray", "#C925D1"),
    "codedeploy": ("resIcon=mxgraph.aws4.codedeploy", "#C925D1"),
}

_RES_POINTS = ("points=[[0,0,0],[0.25,0,0],[0.5,0,0],[0.75,0,0],[1,0,0],[0,1,0],[0.25,1,0],"
               "[0.5,1,0],[0.75,1,0],[1,1,0],[0,0.25,0],[0,0.5,0],[0,0.75,0],[1,0.25,0],"
               "[1,0.5,0],[1,0.75,0]];")
_LABEL = ("verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;"
          "whiteSpace=wrap;fontSize=11;fontColor=#232F3E;labelBackgroundColor=none;")

_GROUPS = {
    "cloud": ("shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_aws_cloud_alt;"
              "strokeColor=#232F3E;fontColor=#232F3E;dashed=0;"),
    "account": ("shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_account;"
                "strokeColor=#CD2264;fontColor=#CD2264;dashed=0;"),
    "region": ("shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_region;"
               "strokeColor=#00A4A6;fontColor=#147EBA;dashed=1;"),
    "org": ("shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_aws_cloud;"
            "strokeColor=#E7157B;fontColor=#E7157B;dashed=0;"),
}
_GROUP_BASE = ("points=[[0,0],[1,0],[1,1],[0,1]];outlineConnect=0;gradientColor=none;html=1;"
               "whiteSpace=wrap;fontSize=13;fontStyle=1;container=1;pointerEvents=0;"
               "collapsible=0;recursiveResize=0;fillColor=none;verticalAlign=top;"
               "align=left;spacingLeft=30;")

# Plain tinted containers (fill, stroke)
TINTS = {
    "green": ("#F2F8EC", "#7AA116"),
    "orange": ("#FFF5EB", "#ED7100"),
    "blue": ("#EEF4FF", "#147EBA"),
    "pink": ("#FDF0F6", "#E7157B"),
    "red": ("#FDECEC", "#DD344C"),
    "purple": ("#F4EEFF", "#8C4FFF"),
    "teal": ("#E8F7F4", "#01A88D"),
    "gray": ("#F7F8FA", "#879196"),
    "white": ("#FFFFFF", "#B6BABF"),
}

EDGE_KINDS = {
    # solid dark: synchronous request/response
    "sync": "strokeColor=#232F3E;",
    # dashed pink: asynchronous event / queue / schedule
    "async": "strokeColor=#E7157B;dashed=1;dashPattern=6 4;",
    # bold orange: AI / Bedrock invocation
    "ai": "strokeColor=#ED7100;strokeWidth=2.5;",
    # dashed red: security control, audit write, deny path
    "sec": "strokeColor=#DD344C;dashed=1;dashPattern=3 3;",
    # dotted grey: future / optional
    "future": "strokeColor=#879196;dashed=1;dashPattern=1 3;",
    # solid green: data replication / backup / deploy
    "data": "strokeColor=#7AA116;strokeWidth=1.5;",
}


class Page:
    def __init__(self, name, width=1800, height=1200):
        self.name, self.width, self.height = name, width, height
        self.cells = []
        self.abs = {}  # id -> (x, y)
        self._n = 0

    def _id(self, prefix="c"):
        self._n += 1
        return f"{prefix}{self._n}"

    def _add(self, cid, value, style, x, y, w, h, parent=None, vertex=True):
        px, py = self.abs.get(parent, (0, 0)) if parent else (0, 0)
        self.abs[cid] = (x, y)
        self.cells.append(dict(id=cid, value=value, style=style, parent=parent or "1",
                               vertex=vertex, geo=(x - px, y - py, w, h)))
        return cid

    # --- primitives -------------------------------------------------------
    def title(self, text, sub=None):
        v = f"<b>{text}</b>" + (f"<br><font style='font-size:12px' color='#545B64'>{sub}</font>" if sub else "")
        self._add(self._id("t"), v, "text;html=1;fontSize=20;align=left;verticalAlign=top;whiteSpace=wrap;",
                  40, 16, 1400, 50)

    def group(self, cid, label, x, y, w, h, kind="region", parent=None):
        style = _GROUP_BASE + _GROUPS[kind]
        return self._add(cid, label, style, x, y, w, h, parent)

    def zone(self, cid, label, x, y, w, h, tint="gray", parent=None, dashed=False):
        fill, stroke = TINTS[tint]
        style = (f"rounded=1;arcSize=2;whiteSpace=wrap;html=1;container=1;pointerEvents=0;collapsible=0;"
                 f"recursiveResize=0;fillColor={fill};strokeColor={stroke};verticalAlign=top;align=left;"
                 f"spacingLeft=10;spacingTop=4;fontSize=13;fontStyle=1;fontColor={stroke};"
                 + ("dashed=1;" if dashed else ""))
        return self._add(cid, label, style, x, y, w, h, parent)

    def icon(self, cid, res, label, x, y, parent=None, size=48):
        frag, color = _RES[res]
        if frag.startswith("SHAPE="):
            style = (f"sketch=0;outlineConnect=0;fillColor={color};strokeColor=none;dashed=0;aspect=fixed;"
                     f"pointerEvents=1;shape={frag[6:]};" + _LABEL)
        else:
            style = (f"sketch=0;{_RES_POINTS}outlineConnect=0;fillColor={color};strokeColor=#ffffff;"
                     f"dashed=0;aspect=fixed;shape=mxgraph.aws4.resourceIcon;{frag};" + _LABEL)
        return self._add(cid, label, style, x, y, size, size, parent)

    def users(self, cid, label, x, y, parent=None):
        style = ("sketch=0;outlineConnect=0;fillColor=#232F3E;strokeColor=none;dashed=0;aspect=fixed;"
                 "pointerEvents=1;shape=mxgraph.aws4.users;" + _LABEL)
        return self._add(cid, label, style, x, y, 48, 48, parent)

    def client(self, cid, label, x, y, parent=None):
        style = ("sketch=0;outlineConnect=0;fillColor=#232F3E;strokeColor=none;dashed=0;aspect=fixed;"
                 "pointerEvents=1;shape=mxgraph.aws4.client;" + _LABEL)
        return self._add(cid, label, style, x, y, 48, 48, parent)

    def box(self, cid, label, x, y, w=140, h=50, tint="white", parent=None, dashed=False, bold=False):
        fill, stroke = TINTS[tint]
        style = (f"rounded=1;arcSize=8;whiteSpace=wrap;html=1;fontSize=11;fillColor={fill};"
                 f"strokeColor={stroke};fontColor=#232F3E;" + ("dashed=1;" if dashed else "")
                 + ("fontStyle=1;" if bold else ""))
        return self._add(cid, label, style, x, y, w, h, parent)

    def ext(self, cid, label, x, y, w=140, h=50, parent=None, dashed=False):
        return self.box(cid, label, x, y, w, h, "gray", parent, dashed)

    def note(self, text, x, y, w=260, h=80, parent=None):
        style = ("shape=note;size=14;whiteSpace=wrap;html=1;fontSize=11;align=left;verticalAlign=top;"
                 "spacingLeft=6;spacingTop=2;fillColor=#FFF9DB;strokeColor=#E9D58A;fontColor=#232F3E;")
        return self._add(self._id("n"), text, style, x, y, w, h, parent)

    def deny(self, x, y, label="no path", parent=None):
        style = ("shape=mxgraph.basic.x;fillColor=#DD344C;strokeColor=none;html=1;"
                 "verticalLabelPosition=bottom;verticalAlign=top;fontSize=11;fontColor=#DD344C;fontStyle=1;")
        return self._add(self._id("x"), label, style, x, y, 26, 26, parent)

    def edge(self, src, dst, label="", kind="sync", both=False, style_extra=""):
        style = ("edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;fontSize=10;fontColor=#232F3E;"
                 "endArrow=block;endFill=1;endSize=6;labelBackgroundColor=#FFFFFF;jumpStyle=arc;"
                 + EDGE_KINDS[kind] + ("startArrow=block;startFill=1;startSize=6;" if both else "")
                 + style_extra)
        cid = self._id("e")
        self.cells.append(dict(id=cid, value=label, style=style, parent="1", vertex=False,
                               src=src, dst=dst))
        return cid

    def legend(self, x, y):
        g = self.zone(self._id("lg"), "Legend", x, y, 300, 170, "white")
        rows = [("sync", "Synchronous request (HTTPS / SDK)"),
                ("async", "Asynchronous event / queue / schedule"),
                ("ai", "Amazon Bedrock invocation (EU only)"),
                ("sec", "Security control / audit / deny path"),
                ("data", "Backup / replication / deployment"),
                ("future", "Future or optional")]
        for i, (k, txt) in enumerate(rows):
            yy = y + 34 + i * 22
            a = self._add(self._id("la"), "", "text;html=1;", x + 12, yy, 2, 2, g)
            b = self._add(self._id("lb"), "", "text;html=1;", x + 70, yy, 2, 2, g)
            self.edge(a, b, "", k)
            self._add(self._id("lt"), txt, "text;html=1;fontSize=10;align=left;verticalAlign=middle;",
                      x + 80, yy - 9, 210, 18, g)

    # --- serialisation ----------------------------------------------------
    def to_element(self, idx):
        d = ET.Element("diagram", id=f"page-{idx}", name=self.name)
        m = ET.SubElement(d, "mxGraphModel", dx="1400", dy="900", grid="1", gridSize="10", guides="1",
                          tooltips="1", connect="1", arrows="1", fold="1", page="1", pageScale="1",
                          pageWidth=str(self.width), pageHeight=str(self.height), math="0",
                          shadow="0", adaptiveColors="auto")
        r = ET.SubElement(m, "root")
        ET.SubElement(r, "mxCell", id="0")
        ET.SubElement(r, "mxCell", id="1", parent="0")
        ids = {c["id"] for c in self.cells}
        for c in self.cells:
            attrs = dict(id=c["id"], value=c["value"], style=c["style"], parent=c["parent"])
            if c["vertex"]:
                attrs["vertex"] = "1"
                e = ET.SubElement(r, "mxCell", attrs)
                x, y, w, h = c["geo"]
                ET.SubElement(e, "mxGeometry", x=str(x), y=str(y), width=str(w), height=str(h),
                              **{"as": "geometry"})
            else:
                for end in ("src", "dst"):
                    if c[end] not in ids:
                        raise ValueError(f"{self.name}: edge {c['id']} references unknown id {c[end]}")
                attrs.update(edge="1", source=c["src"], target=c["dst"])
                e = ET.SubElement(r, "mxCell", attrs)
                ET.SubElement(e, "mxGeometry", relative="1", **{"as": "geometry"})
        return d


def write(pages, path):
    mx = ET.Element("mxfile", host="Electron", agent="qmath-architecture-generator", version="24.7.17")
    for i, p in enumerate(pages, 1):
        mx.append(p.to_element(i))
    ET.indent(mx)
    ET.ElementTree(mx).write(path, encoding="utf-8", xml_declaration=True)
