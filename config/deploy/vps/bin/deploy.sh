#!/bin/bash

set -euo pipefail

cd "$( dirname "${BASH_SOURCE[0]}" )"

case "${SSH_ORIGINAL_COMMAND:-}" in
    dev)
        exec ./deploy_dev.sh
        exit 0
        ;;
    test1)
        exec ./deploy_test.sh test1
        exit 0
        ;;
    test2)
        exec ./deploy_test.sh test2
        exit 0
        ;;
    test3)
        exec ./deploy_test.sh test3
        exit 0
        ;;
    *)
	    exec ./deploy_production.sh
	    exit 0
            ;;
esac
