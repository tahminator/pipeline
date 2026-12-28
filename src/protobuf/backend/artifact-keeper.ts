import type {
  IProtobufCompilerBackendStrategy,
  ProtobufCompilerBackendPublishArgs,
} from "./types";

import {
  type ProtobufArtifactKeeperBackend,
  type ProtobufGoTargetLanguageOptions,
  type ProtobufJavaTargetLanguageOptions,
  type ProtobufRustTargetLanguageOptions,
  type ProtobufTargetLanguageOptions,
  ProtobufTargetLanguage,
} from "../types";
import { ArtifactKeeperGoPublisher } from "./publisher/go";
import { ArtifactKeeperJavaPublisher } from "./publisher/java";
import { ArtifactKeeperRustPublisher } from "./publisher/rust/index";

interface ArtifactKeeperPublisher<T extends ProtobufTargetLanguageOptions> {
  isPublished(args: {
    generatedDirectory: string;
    options: T;
  }): Promise<boolean>;
  publish(args: { generatedDirectory: string; options: T }): Promise<void>;
}

/**
 * Select the publisher for one target language.
 *
 * ```text
 * The language publishers contain the package-manager rules.
 * This class only routes the publish request.
 * ```
 */
export class ArtifactKeeperProtobufCompilerBackend implements IProtobufCompilerBackendStrategy {
  constructor(private readonly config: ProtobufArtifactKeeperBackend) {}

  async publish({
    generatedDirectory,
    targetLanguage,
    options,
  }: ProtobufCompilerBackendPublishArgs): Promise<void> {
    switch (targetLanguage) {
      case ProtobufTargetLanguage.JAVA:
        return await this.publishWith(
          new ArtifactKeeperJavaPublisher(this.config),
          targetLanguage,
          generatedDirectory,
          options as ProtobufJavaTargetLanguageOptions,
        );
      case ProtobufTargetLanguage.RUST:
        return await this.publishWith(
          new ArtifactKeeperRustPublisher(this.config),
          targetLanguage,
          generatedDirectory,
          options as ProtobufRustTargetLanguageOptions,
        );
      case ProtobufTargetLanguage.GO:
        return await this.publishWith(
          new ArtifactKeeperGoPublisher(this.config),
          targetLanguage,
          generatedDirectory,
          options as ProtobufGoTargetLanguageOptions,
        );
    }
  }

  private async publishWith<T extends ProtobufTargetLanguageOptions>(
    publisher: ArtifactKeeperPublisher<T>,
    targetLanguage: ProtobufTargetLanguage,
    generatedDirectory: string,
    options: T,
  ): Promise<void> {
    if (
      this.config.skipExisting &&
      (await publisher.isPublished({ generatedDirectory, options }))
    ) {
      console.log(
        `${ProtobufTargetLanguage[targetLanguage]} ${options.version} is already published, skipping.`,
      );
      return;
    }

    await publisher.publish({ generatedDirectory, options });
  }
}
