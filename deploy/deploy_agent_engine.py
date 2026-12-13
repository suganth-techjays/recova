"""Deploy the Recova supervisor ADK agent to Vertex AI Agent Engine.

    backend/venv/bin/python deploy/deploy_agent_engine.py https://recova-xxxx.run.app

Then register it in Gemini Enterprise (console: Gemini Enterprise > Apps > your app >
Agents > Add agent > Custom agent via Agent Engine, and paste the resource name printed below).
"""
import os
import subprocess
import sys

import vertexai
from vertexai import agent_engines

PROJECT = os.environ.get("PROJECT", "recova-hackathon-1212")
LOCATION = os.environ.get("AGENT_LOCATION", "us-central1")
BUCKET = os.environ.get("STAGING_BUCKET", f"gs://{PROJECT}-agent-staging")

api_url = sys.argv[1].rstrip("/")
key = subprocess.run(["gcloud", "secrets", "versions", "access", "latest", "--secret",
                      "recova-access-key", "--project", PROJECT],
                     capture_output=True, text=True, check=True).stdout.strip()
subprocess.run(["gcloud", "storage", "buckets", "create", BUCKET, "--project", PROJECT,
                "--location", LOCATION], capture_output=True)

AGENTS = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "agents"))
os.chdir(AGENTS)  # extra_packages must be a clean relative path
subprocess.run(["find", ".", "-name", "__pycache__", "-prune", "-exec", "rm", "-rf", "{}", "+"])
sys.path.insert(0, AGENTS)
os.environ["RECOVA_API_URL"] = api_url
os.environ["RECOVA_ACCESS_KEY"] = key
from recova_supervisor.agent import root_agent  # noqa: E402

vertexai.init(project=PROJECT, location=LOCATION, staging_bucket=BUCKET)
app = agent_engines.AdkApp(agent=root_agent, enable_tracing=True)
remote = agent_engines.create(
    app,
    display_name="Recova supervisor",
    description="Collections supervisor assistant: portfolio, promises, disputes, compliance, "
                "and decisions the Recova voice agent hands to a human.",
    requirements=["google-adk==2.16.1", "google-cloud-aiplatform[agent_engines,adk]==2.12.0"],
    extra_packages=["recova_supervisor"],
    env_vars={"RECOVA_API_URL": api_url, "RECOVA_ACCESS_KEY": key,
              "RECOVA_MODEL_LOCATION": "global"},
)
print("Agent Engine resource:", remote.resource_name)
