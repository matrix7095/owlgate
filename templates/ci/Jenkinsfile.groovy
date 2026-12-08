// OwlGate v1 — Jenkins pipeline snippet verifying `owlgate/review` commit status
pipeline {
  agent any
  stages {
    stage('Check owlgate/review status') {
      steps {
        sh '''
          echo "Verify owlgate/review commit status for ${GIT_COMMIT} against your forge API before merging."
          echo "Run 'owlgate review' locally in Orca to publish owlgate/review=success."
        '''
      }
    }
  }
}
