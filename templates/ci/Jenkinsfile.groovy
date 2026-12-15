// Trusted Jenkins pipeline for GitHub. Supply REPO and HEAD_SHA from the PR trigger.
pipeline {
  agent any
  options { skipDefaultCheckout() }
  environment { API_URL = 'https://api.github.com' }
  stages {
    stage('Check OwlGate review') {
      steps {
        withCredentials([string(credentialsId: 'owlgate-status-read', variable: 'STATUS_TOKEN')]) {
          sh '''
node --input-type=module <<'JS'
const env = process.env
const sha = env.HEAD_SHA
if (!/^[0-9a-f]{40}$/i.test(sha || "")) throw Error("Expected the full source commit SHA")
const url = env.API_URL + "/repos/" + env.REPO + "/commits/" + sha + "/status"
const headers = { Authorization: "Bearer " + env.STATUS_TOKEN }
const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(15000) })
if (!response.ok) throw Error("Status API returned " + response.status)
const data = await response.json()
if (data.sha !== sha) throw Error("Unexpected status SHA")
const rows = data.statuses
const matches = rows.filter(row => row.context === "owlgate/review")
if (matches.length !== 1 || matches[0].state !== "success") {
  throw Error("Expected one successful owlgate/review status on " + sha)
}
JS
'''
        }
      }
    }
  }
}
