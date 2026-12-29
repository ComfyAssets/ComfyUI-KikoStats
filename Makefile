# ComfyUI-KikoStats Development Makefile

.PHONY: help install test coverage test-js test-comfyui test-all lint format type-check quality-check clean setup dev ci

# Python and virtual environment setup
PYTHON := python3
VENV_DIR := .venv
VENV_BIN := $(VENV_DIR)/bin
VENV_PYTHON := $(VENV_BIN)/python
VENV_PIP := $(VENV_BIN)/pip

# Check if we're in a virtual environment, if not use venv
ifeq ($(VIRTUAL_ENV),)
	PYTHON_CMD := $(VENV_PYTHON)
	PIP_CMD := $(VENV_PIP)
else
	PYTHON_CMD := python
	PIP_CMD := pip
endif

# Default target
help:
	@echo "ComfyUI-KikoStats Development Commands"
	@echo "======================================"
	@echo ""
	@echo "Setup Commands:"
	@echo "  setup          - Initial development setup"
	@echo "  install        - Install development dependencies"
	@echo ""
	@echo "Code Quality:"
	@echo "  format         - Format code with black"
	@echo "  lint           - Lint code with flake8"
	@echo "  type-check     - Type checking with mypy"
	@echo "  quality-check  - Run all quality checks"
	@echo ""
	@echo "Testing:"
	@echo "  test           - Run the unit tests (pytest)"
	@echo "  coverage       - Unit tests with the 80% coverage gate"
	@echo "  test-js        - JavaScript unit tests"
	@echo "  test-comfyui   - Browser suite on a disposable ComfyUI"
	@echo "  test-all       - All three"
	@echo ""
	@echo "Utilities:"
	@echo "  clean          - Clean up temporary files"
	@echo "  help           - Show this help message"

# Setup and installation
setup: $(VENV_DIR)
	@echo "✅ ComfyUI-KikoStats development environment ready"
	@echo "Virtual environment created. Dependencies installed."

$(VENV_DIR):
	@echo "Creating virtual environment..."
	$(PYTHON) -m venv $(VENV_DIR)
	@echo "Installing development dependencies..."
	$(VENV_PIP) install --upgrade pip
	$(VENV_PIP) install -r requirements-dev.txt
	@echo "✅ Virtual environment created and dependencies installed"

install: $(VENV_DIR)
	@echo "Installing/updating development dependencies..."
	$(PIP_CMD) install --upgrade pip
	$(PIP_CMD) install -r requirements-dev.txt
	@echo "✅ Dependencies installed"

# Code quality
format: $(VENV_DIR)
	@echo "Formatting code with black..."
	$(PYTHON_CMD) -m black .
	@echo "✅ Code formatted"

lint: $(VENV_DIR)
	@echo "Linting with flake8..."
	$(PYTHON_CMD) -m flake8 . --count --select=E9,F63,F7,F82 --show-source --statistics --exclude=venv,.venv
	$(PYTHON_CMD) -m flake8 . --count --exit-zero --max-complexity=10 --max-line-length=127 --statistics --exclude=venv,.venv
	@echo "✅ Linting completed"

type-check: $(VENV_DIR)
	@echo "Type checking with mypy..."
	$(PYTHON_CMD) -m mypy kikostats/ --ignore-missing-imports --no-strict-optional || true
	@echo "✅ Type checking completed"

quality-check: format lint type-check
	@echo "✅ All quality checks completed"

# Testing
test: $(VENV_DIR)
	$(PYTHON_CMD) -m pytest tests/unit -v

coverage: $(VENV_DIR)
	$(PYTHON_CMD) -m pytest tests/unit --cov=kikostats --cov-report=term-missing --cov-fail-under=80

# JavaScript unit tests (node --test). Needs `npm ci --ignore-scripts --prefix tools/testing` once.
test-js:
	npm test --prefix tools/testing

# Browser suite on a disposable CPU ComfyUI. See TESTING.md for KIKOSTATS_COMFY_SOURCE and KIKOSTATS_TEST_PYTHON.
test-comfyui:
	npm run test:comfyui --prefix tools/testing

test-all: coverage test-js test-comfyui

# Utilities
clean:
	@echo "Cleaning up temporary files..."
	find . -type f -name "*.pyc" -delete
	find . -type d -name "__pycache__" -delete
	find . -type d -name "*.egg-info" -exec rm -rf {} +
	find . -type d -name ".pytest_cache" -exec rm -rf {} +
	find . -type d -name ".mypy_cache" -exec rm -rf {} +
	rm -rf build/
	rm -rf dist/
	@echo "✅ Cleanup completed"

# Development workflows
dev: test
	@echo "✅ Ready for development!"

ci: quality-check coverage
	@echo "✅ CI checks passed!"
