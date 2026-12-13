#!/usr/bin/env bash
# Deploy Recova to Cloud Run (console + API + Twilio webhooks + voice bridge in one service).
# Needs: backend/.env with ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER.
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT=${PROJECT:-recova-hackathon-1212}
REGION=${REGION:-us-central1}
SERVICE=${SERVICE:-recova}
envval() { grep "^$1=" backend/.env | head -1 | cut -d= -f2-; }

secret() {  # name value
  if gcloud secrets describe "$1" --project "$PROJECT" >/dev/null 2>&1; then
    printf %s "$2" | gcloud secrets versions add "$1" --project "$PROJECT" --data-file=- >/dev/null
  else
    printf %s "$2" | gcloud secrets create "$1" --project "$PROJECT" --replication-policy=automatic --data-file=- >/dev/null
  fi
}
secret twilio-account-sid "$(envval ACCOUNT_SID)"
secret twilio-auth-token "$(envval TWILIO_AUTH_TOKEN)"
if ! gcloud secrets describe recova-access-key --project "$PROJECT" >/dev/null 2>&1; then
  secret recova-access-key "$(python3 -c 'import secrets;print(secrets.token_urlsafe(9))')"
fi

PN=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
SA="$PN-compute@developer.gserviceaccount.com"
for role in roles/aiplatform.user roles/secretmanager.secretAccessor roles/cloudbuild.builds.builder \
            roles/logging.logWriter roles/artifactregistry.writer roles/storage.objectAdmin; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role="$role" \
    --condition=None >/dev/null
done

gcloud run deploy "$SERVICE" --project "$PROJECT" --region "$REGION" --source . \
  --allow-unauthenticated --min-instances 1 --max-instances 1 --session-affinity \
  --timeout 3600 --cpu 2 --memory 2Gi --no-cpu-throttling \
  --set-env-vars "GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=us-central1,DJANGO_DEBUG=0,TWILIO_PHONE_NUMBER=$(envval TWILIO_PHONE_NUMBER),DEMO_LEAD_PHONE=$(envval DEMO_LEAD_PHONE),DEMO_LEAD_DOB=$(envval DEMO_LEAD_DOB)" \
  --set-secrets "ACCOUNT_SID=twilio-account-sid:latest,TWILIO_AUTH_TOKEN=twilio-auth-token:latest"

URL=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format='value(status.url)')
gcloud run services update "$SERVICE" --project "$PROJECT" --region "$REGION" \
  --update-env-vars "PUBLIC_URL=$URL" >/dev/null
echo "Recova is live at $URL"
echo "Phone app: $URL/m"
