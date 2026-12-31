## lulu R script

args <- commandArgs(TRUE)
print(args)
otu_table <- args[1]
match <- args[2]
filename <- args[3]
token <- args[4]
coocur <- args[5]

setwd(paste("/app/data/", token, "/", sep=""))

# import the data
# name of the identifier column: ASV_ID for DADA2 tables, OTU_ID otherwise
header <- strsplit(readLines(otu_table, n=1), "\t")[[1]]
id_column <- if (header[1] == "ASV_ID") "ASV_ID" else "OTU_ID"
otu_table <- read.table(otu_table, header=TRUE, sep="\t", row.names=1)
# test if file contains actually matches
info <- file.info(match)
empty <- rownames(info[info$size == 0, ])
if (length(empty) == 0)
{
	match <- read.table(match, sep="\t")
} else {
	stop("The match file is empty, your similarity cutoff might be too high...")
}

require(lulu)
# split the otu table as outputed by slim: sample counts, then the optional annotation
# IDTAXA adds 2 columns (taxon, idtaxa_confidence), vsearch adds 3 (taxon, mean identity, ref ids)
n_col <- ncol(otu_table)
if (identical(tail(colnames(otu_table), 2), c("taxon", "idtaxa_confidence"))) {
	n_taxo <- 2
} else if (n_col >= 3 && !is.numeric(otu_table[,n_col-2])) {
	n_taxo <- 3
} else {
	n_taxo <- 0
}
otu_id <-  rownames(otu_table)
# drop=FALSE: stay a data frame whatever the number of columns
otu <- otu_table[, seq_len(n_col - n_taxo), drop=FALSE]
taxo <- otu_table[, n_col - n_taxo + seq_len(n_taxo), drop=FALSE]

# need to do that otherwise it is taken as factors
match[,1] <- as.character(match[,1])
match[,2] <- as.character(match[,2])

# launch the post-clustering
tmp <- lulu(otu, match, coocur)
# remap the taxonomy and OTU id
kept <- rownames(tmp$curated_table)
otu_lulu <- cbind(OTU_ID = kept, tmp$curated_table)
if (n_taxo > 0) otu_lulu <- cbind(otu_lulu, taxo[kept, , drop=FALSE])
colnames(otu_lulu)[1] <- id_column
# resort by OTU/ASV number
otu_lulu <- otu_lulu[kept[order(as.numeric(sub("^(OTU|ASV)", "", kept)))],]


write.table(otu_lulu, file = filename, quote = F, sep="\t", row.names = F)
