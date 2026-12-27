"""Exchange an iRobot login for local device credentials, entirely in memory."""
import json
import urllib.parse
import urllib.request


def _get(url):
    return json.load(urllib.request.urlopen(url, timeout=20))


def _post_form(url, data):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(data).encode())
    return json.load(urllib.request.urlopen(req, timeout=20))


def _post_json(url, obj):
    req = urllib.request.Request(url, data=json.dumps(obj).encode(),
                                 headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))


def robots(email, password):
    # 1) discovery -> gigya key + iRobot httpBase
    disc = _get("https://disc-prod.iot.irobotapi.com/v1/discover/endpoints?country_code=US")
    deployment = disc["deployments"][next(iter(disc["deployments"]))]
    http_base = deployment["httpBase"]
    apikey = disc["gigya"]["api_key"]
    gigya_base = disc["gigya"]["datacenter_domain"]

    # 2) gigya login -> UID + signature
    g = _post_form(f"https://accounts.{gigya_base}/accounts.login", {
        "apiKey": apikey, "targetenv": "mobile", "loginID": email,
        "password": password, "format": "json", "targetEnv": "mobile",
    })
    if "UID" not in g:
        raise ValueError("iRobot login failed")

    # 3) iRobot login -> robots{blid: {password, name, ...}}
    login = _post_json(f"{http_base}/v2/login", {
        "app_id": "ANDROID-C7FB240E-DF34-42D7-AE4E-A8C17079A294",
        "assume_robot_ownership": "0",
        "gigya": {"signature": g["UIDSignature"], "timestamp": g["signatureTimestamp"], "uid": g["UID"]},
    })
    return [(info.get("name") or "Roomba", blid, info["password"])
            for blid, info in login.get("robots", {}).items() if info.get("password")]
