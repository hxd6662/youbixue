#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一键启动脚本 - 优必学作业版（FastAPI + Bootstrap 5）
"""
import sys
import os
import subprocess
import time

def print_banner():
    print("=" * 60)
    print("    Youbixue - FastAPI + Bootstrap 5 Assignment Build")
    print("=" * 60)
    print()

def check_python():
    print("[1/4] Checking Python environment...")
    version = sys.version_info
    if version.major < 3 or (version.major == 3 and version.minor < 10):
        print(f"[ERROR] Need Python 3.10+, current: {version.major}.{version.minor}")
        return False
    print(f"[OK] Python version: {version.major}.{version.minor}.{version.micro}")
    return True

def install_dependencies():
    print("\n[2/4] Installing dependencies...")
    try:
        subprocess.run([sys.executable, "-m", "pip", "install", "-r", "requirements.txt"], check=True)
        print("[OK] Dependencies installed!")
        return True
    except Exception as e:
        print(f"[ERROR] Failed to install dependencies: {e}")
        return False

def setup_database():
    print("\n[3/4] Setting up database...")
    print()
    print("Please choose database option:")
    print("  1. MySQL (configure .env first)")
    print("  2. Continue without setup (already configured)")
    print()
    
    choice = input("Enter option (1-2, default 2): ").strip() or "2"
    
    if choice == "1":
        print("\nSetting up MySQL...")
        try:
            subprocess.run([sys.executable, "scripts/setup_mysql.py"], check=True)
            subprocess.run([sys.executable, "scripts/init_db.py"], check=True)
            print("[OK] MySQL setup complete!")
        except Exception as e:
            print(f"[ERROR] MySQL setup failed: {e}")
            print("  You can configure manually and continue.")
    else:
        print("[OK] Skipping database setup.")
    
    return True

def start_server():
    print("\n[4/4] Starting backend server...")
    print()
    print("=" * 60)
    print("Server is about to start!")
    print()
    print("Access:")
    print("  - API Documentation: http://localhost:8001/docs")
    print("  - Web Frontend (Bootstrap 5): http://localhost:8001/bootstrap/")
    print("  - WebGL Landing: http://localhost:8001/v3/")
    print()
    print("Press Ctrl+C to stop server")
    print("=" * 60)
    print()
    
    time.sleep(2)
    
    try:
        subprocess.run([sys.executable, "src/app.py"], check=True)
    except KeyboardInterrupt:
        print("\n\nServer stopped!")
    except Exception as e:
        print(f"\n[ERROR] Server failed to start: {e}")

def main():
    print_banner()
    
    if not check_python():
        return
    
    if not install_dependencies():
        return
    
    if not setup_database():
        return
    
    start_server()

if __name__ == "__main__":
    main()
