### Rename the header of the rep-set fasta into OTU_ID for producing a pariwise match list

import argparse
import re
from Bio import SeqIO


def table_id(record):
	"""Identifier of the sequence in the OTU/ASV table"""
	# DADA2 ASVs are named in their header. OTU filtering appends a "cluster=" that the table doesn't use
	name = record.id.split(";")[0]
	if re.fullmatch(r"ASV[0-9]+", name):
		return name
	return record.description.split("cluster=")[1].split(";")[0]


def main():
	parser = argparse.ArgumentParser()
	parser.add_argument('--input', '-i', required=True, help='input fasta to rename')
	parser.add_argument('--output', '-o', required=False, help='output for LULU, keep only OTU_ID')
	# parser.add_argument('--output_rep_set', '-or', required=False, help='output as representative, >OTU_ID;ISU_ID;size=')
	args = parser.parse_args()

	with open(str(args.output), 'w') as fw:
		for record in SeqIO.parse(args.input, "fasta"):
			if args.input and args.output != "": # and args.output_rep_set == "":
				fw.write('>' + table_id(record) + '\n')
				fw.write(str(record.seq + '\n'))

			else:
				print("\nWrong argument given for trim position\n")
				parser.print_help()
				exit(1)


if __name__ == "__main__":
	main()
