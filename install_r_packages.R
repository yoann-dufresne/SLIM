# R packages of SLIM, installed by the Dockerfile.
#
# Versions are frozen, so that two builds give the same tools:
#  - CRAN: the base image points to a snapshot of 2021-05-17
#  - Bioconductor 3.11, the release made for R 4.0, no longer updated
#  - DECIPHER by version, dada2 and lulu by commit

bioc <- "https://bioconductor.org/packages/3.11"
options(repos = c(getOption("repos")["CRAN"],
                  BioCsoft = paste0(bioc, "/bioc"),
                  BioCann = paste0(bioc, "/data/annotation")),
        timeout = 600)

# Dependencies of dada2, DECIPHER, lulu and of the scripts in lib/R_scripts
install.packages(c("BiocGenerics", "Biostrings", "IRanges", "ShortRead", "XVector",
                   "DBI", "RSQLite", "Rcpp", "RcppParallel", "ggplot2", "reshape2",
                   "dplyr", "seqinr"), Ncpus = 2)

install_tarball <- function(url) {
  tarball <- file.path(tempdir(), basename(url))
  download.file(url, tarball)
  install.packages(tarball, repos = NULL, type = "source")
}

install_tarball(paste0(bioc, "/bioc/src/contrib/Archive/DECIPHER/DECIPHER_2.16.0.tar.gz"))
# tag v1.16
install_tarball("https://github.com/benjjneb/dada2/archive/8bedfb47dd868758ed8b6213b81116b972342e50.tar.gz")
install_tarball("https://github.com/tobiasgf/lulu/archive/50187ba8bb5eb3a36f4509e8dc0a7aeaa63a1e75.tar.gz")

# install.packages only warns when it fails: stop the build here if something is missing
expected <- c(dada2 = "1.16.0", DECIPHER = "2.16.0", lulu = "0.1.0", seqinr = NA)
for (package in names(expected)) {
  library(package, character.only = TRUE)
  version <- as.character(packageVersion(package))
  message(package, " ", version)
  if (!is.na(expected[[package]]) && version != expected[[package]])
    stop(package, ": version ", expected[[package]], " expected")
}
