FROM python:3.11-slim-bookworm@sha256:0f6686ddd2ccdb042d2b5b15f1cc6f015b2fdf5dc159fcccd9d4ad9d70904898
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libxrender1 libxkbcommon0 libsm6 libice6 libxfixes3 libxi6 libxxf86vm1 libxrandr2 libxinerama1 libgomp1 libegl1 libdbus-1-3 libasound2 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/prism
COPY requirements.txt .
RUN python -I -m pip install --no-cache-dir --only-binary=:all: --require-hashes -r requirements.txt
COPY scene.py isolated.py ./
ENV HOME=/tmp TZ=UTC OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
USER 65534:65534
ENTRYPOINT ["python","-I","-B","/opt/prism/isolated.py"]
