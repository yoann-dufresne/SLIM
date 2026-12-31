#!/usr/bin/env python3
"""Extract the regular files of a tar archive into one directory.

Nothing from the archive is used as a path: the files are written as 0, 1, 2...
and their names are printed as JSON, to be checked by the server.
Links and special files are not extracted.
"""
import json
import os
import shutil
import sys
import tarfile


def main(archive, directory):
	files = []
	ignored = []

	with tarfile.open(archive, 'r:*') as tar:
		for member in tar:
			if member.isdir():
				continue
			name = os.path.basename(member.name)
			if not member.isfile():
				ignored.append(name)
				continue

			tmp_name = str(len(files))
			with tar.extractfile(member) as source, open(os.path.join(directory, tmp_name), 'xb') as target:
				shutil.copyfileobj(source, target)
			files.append({'tmp': tmp_name, 'name': name})

	json.dump({'files': files, 'ignored': ignored}, sys.stdout)


if __name__ == '__main__':
	main(sys.argv[1], sys.argv[2])
