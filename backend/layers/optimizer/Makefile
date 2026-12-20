# Built by `sam build` (BuildMethod: makefile). Copies the repo-root optimizer/ package into the layer.
# Lambda puts layer python/ on sys.path (/opt/python), so handlers can `import optimizer`.
REPO_ROOT := $(abspath $(dir $(abspath $(lastword $(MAKEFILE_LIST))))/../../..)

build-OptimizerLayer:
	mkdir -p "$(ARTIFACTS_DIR)/python"
	cp -r "$(REPO_ROOT)/optimizer" "$(ARTIFACTS_DIR)/python/optimizer"
	rm -rf "$(ARTIFACTS_DIR)/python/optimizer/__pycache__"
	# Scenarios too large for DynamoDB (400 KB item limit); see backend/handlers/common.py
	mkdir -p "$(ARTIFACTS_DIR)/python/scenario_data"
	cp "$(REPO_ROOT)"/data/scenarios/*.json.gz "$(ARTIFACTS_DIR)/python/scenario_data/"
