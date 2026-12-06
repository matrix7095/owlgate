// owlgate/attest template for Jenkins + Self-Hosted Git (Section 4.8)
pipeline {
  agent any
  options {
    skipDefaultCheckout(true)
    timeout(time: 5, unit: 'MINUTES')
  }
  environment {
    OWLGATE_ATTEST_KEY = credentials('owlgate-attest-key')
  }
  stages {
    stage('Verify Attestation') {
      steps {
        sh '''
          set -eu
          WORK_DIR="$(mktemp -d)"
          trap 'rm -rf "$WORK_DIR"' EXIT
          cd "$WORK_DIR"
          git init --bare repo.git >/dev/null
          git --git-dir=repo.git fetch --no-tags "$GIT_URL" \
            "refs/tags/owlgate/attest/${GIT_COMMIT}:refs/tags/owlgate/attest/${GIT_COMMIT}"
          owlgate attest verify --git-dir repo.git --sha "$GIT_COMMIT"
        '''
      }
    }
  }
}
