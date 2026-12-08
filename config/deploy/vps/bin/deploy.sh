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
    production)
	    exec ./deploy_production.sh
	    exit 0
            ;;
    *)
	    echo "Unknown deploy command: ${SSH_ORIGINAL_COMMAND:-}" >&2
        echo "Available commands: dev, test1, test2, test3, production" >&2
	    exit 0
        ;;
esac
