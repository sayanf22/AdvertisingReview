# Disposable "fresh VPS" for the Linux check (D30): Ubuntu 24.04 with systemd as PID 1.
# Only systemd is added; setup-server.sh installs everything else, as on the real server.
# Run with: docker run -d --privileged --cgroupns=host -v /sys/fs/cgroup:/sys/fs/cgroup:rw ...
FROM ubuntu:24.04

ENV container=docker \
    DEBIAN_FRONTEND=noninteractive

RUN apt-get update -q \
 && apt-get install -y -q --no-install-recommends systemd systemd-sysv dbus ca-certificates sudo iproute2 \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/* \
 # Units that make no sense in a container.
 && systemctl mask systemd-firstboot.service systemd-udevd.service systemd-udev-trigger.service \
      systemd-modules-load.service getty.target console-getty.service sys-kernel-config.mount \
      sys-kernel-debug.mount sys-kernel-tracing.mount systemd-remount-fs.service

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
